// tests/unit/voiceNoteWebSocket.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { handleVoiceNoteWsMessage, resolveOffer, type VoiceNoteDeps } from "../../server/voiceNoteWebSocket";
import { __resetResolvedOffers } from "../../server/voiceNoteWebSocket";
import { VOICE_NOTE_WS } from "@shared/voiceNote";
beforeEach(() => __resetResolvedOffers());

function makeDeps(overrides: Partial<VoiceNoteDeps> = {}): { deps: VoiceNoteDeps; sent: any[]; markers: any[] } {
  const sent: any[] = [];
  const markers: any[] = [];
  const deps: VoiceNoteDeps = {
    send: (userId, payload) => { sent.push({ userId, payload }); return true; },
    isOnline: () => true,
    isIgnored: async () => false,
    createMarker: async (m) => { markers.push(m); return { ...m, id: "marker-1" }; },
    getSender: async (id) => ({ id, username: "Alice" }) as any,
    hasVoiceAccess: () => true,
    ...overrides,
  };
  return { deps, sent, markers };
}

const ALICE = "alice-id";
const BOB = "bob-id";

describe("handleVoiceNoteWsMessage", () => {
  it("ignores non-voiceNote messages", async () => {
    const { deps } = makeDeps();
    const handled = await handleVoiceNoteWsMessage(ALICE, "Alice", { type: "sendMessage" }, deps);
    expect(handled).toBe(false);
  });

  it("relays an offer to an online recipient with fromUserId", async () => {
    const { deps, sent } = makeDeps();
    const msg = { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o1", durationSec: 8, sdp: "x" };
    const handled = await handleVoiceNoteWsMessage(ALICE, "Alice", msg, deps);
    expect(handled).toBe(true);
    // Relayed to Bob, rewritten so `toUserId` is no longer needed and `fromUserId` is set.
    expect(sent).toHaveLength(1);
    expect(sent[0].userId).toBe(BOB);
    expect(sent[0].payload).toMatchObject({ type: VOICE_NOTE_WS.OFFER, fromUserId: ALICE, offerId: "o1", durationSec: 8 });
  });

  it("replies UNAVAILABLE(offline) when recipient is offline and writes no marker", async () => {
    const { deps, sent, markers } = makeDeps({ isOnline: () => false });
    const msg = { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o1", durationSec: 8, sdp: "x" };
    await handleVoiceNoteWsMessage(ALICE, "Alice", msg, deps);
    expect(sent[0].userId).toBe(ALICE);
    expect(sent[0].payload).toMatchObject({ type: VOICE_NOTE_WS.UNAVAILABLE, reason: "offline" });
    expect(markers).toHaveLength(0);
  });

  it("relays an answer to the offerer and writes no marker yet", async () => {
    const { deps, sent, markers } = makeDeps();
    // Register the offer first (Alice→Bob) so the answer relay is authorized.
    await handleVoiceNoteWsMessage(ALICE, "Alice", { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o1", durationSec: 8, sdp: "x" }, deps);
    sent.length = 0;
    const msg = { type: VOICE_NOTE_WS.ANSWER, toUserId: ALICE, offerId: "o1", sdp: "y" };
    await handleVoiceNoteWsMessage(BOB, "Bob", msg, deps);
    // Answer relayed to Alice (the original sender).
    expect(sent.find((s) => s.userId === ALICE)?.payload).toMatchObject({ type: VOICE_NOTE_WS.ANSWER, offerId: "o1" });
    // Accept is not terminal yet — marker is written on COMPLETE, not on answer.
    expect(markers).toHaveLength(0);
  });

  it("drops an ANSWER/ICE from a non-party (signaling-injection guard)", async () => {
    const { deps, sent } = makeDeps();
    // Alice→Bob offer registers offerId "o1".
    await handleVoiceNoteWsMessage(ALICE, "Alice", { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o1", durationSec: 8, sdp: "x" }, deps);
    sent.length = 0;
    const CAROL = "carol-id";
    // Carol (not a party) tries to inject an answer to Alice and ICE to Bob for o1.
    await handleVoiceNoteWsMessage(CAROL, "Carol", { type: VOICE_NOTE_WS.ANSWER, toUserId: ALICE, offerId: "o1", sdp: "evil" }, deps);
    await handleVoiceNoteWsMessage(CAROL, "Carol", { type: VOICE_NOTE_WS.ICE, toUserId: BOB, offerId: "o1", candidate: {} }, deps);
    // Nothing relayed to either party.
    expect(sent).toHaveLength(0);
  });

  it("OFFER from an ignored sender appears unavailable and is not relayed", async () => {
    const { deps, sent, markers } = makeDeps({ isIgnored: async () => true });
    const msg = { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o1", durationSec: 8, sdp: "x" };
    await handleVoiceNoteWsMessage(ALICE, "Alice", msg, deps);
    // Sender told "unavailable" (block not leaked); nothing relayed to Bob; no marker.
    expect(sent).toHaveLength(1);
    expect(sent[0].userId).toBe(ALICE);
    expect(sent[0].payload).toMatchObject({ type: VOICE_NOTE_WS.UNAVAILABLE, reason: "offline" });
    expect(markers).toHaveLength(0);
  });

  it("writes a 'declined' marker once on reject after a registered offer (idempotent), relay sent exactly once", async () => {
    const { deps, sent, markers } = makeDeps();
    // First: ALICE sends an offer to BOB (registers the offer in the server registry)
    const offer = { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o1", durationSec: 10, sdp: "sdp-x" };
    await handleVoiceNoteWsMessage(ALICE, "Alice", offer, deps);

    // Clear sent so we only count reject-related sends
    sent.length = 0;

    // BOB rejects the offer
    const reject = { type: VOICE_NOTE_WS.REJECT, toUserId: ALICE, offerId: "o1" };
    await handleVoiceNoteWsMessage(BOB, "Bob", reject, deps);
    await handleVoiceNoteWsMessage(BOB, "Bob", reject, deps); // duplicate

    // Exactly one declined marker
    expect(markers.filter((m) => m.content === "declined")).toHaveLength(1);
    // Registry values used: senderId=ALICE, receiverId=BOB
    const declinedMarker = markers.find((m) => m.content === "declined");
    expect(declinedMarker?.senderId).toBe(ALICE);
    expect(declinedMarker?.receiverId).toBe(BOB);
    // Relay to the offerer (ALICE) sent exactly once
    expect(sent.filter((s) => s.payload?.type === VOICE_NOTE_WS.REJECT)).toHaveLength(1);
    expect(sent.find((s) => s.payload?.type === VOICE_NOTE_WS.REJECT)?.userId).toBe(ALICE);
  });

  it("fails closed: denies all voice-note signaling when hasVoiceAccess is false", async () => {
    const { deps, sent } = makeDeps({ hasVoiceAccess: () => false });
    const handled = await handleVoiceNoteWsMessage(
      "sender-1",
      "Alice",
      { type: VOICE_NOTE_WS.OFFER, toUserId: "recv-1", offerId: "offer-1", sdp: "x", durationSec: 5 },
      deps,
    );
    expect(handled).toBe(true); // consumed
    // Only an UNAVAILABLE back to the sender; nothing relayed to the recipient.
    expect(sent).toEqual([
      { userId: "sender-1", payload: { type: VOICE_NOTE_WS.UNAVAILABLE, offerId: "offer-1", reason: "offline" } },
    ]);
  });

  it("REJECT for an unknown offerId is dropped (no relay, no marker)", async () => {
    const { deps, sent, markers } = makeDeps();
    // No prior OFFER — offerId "unknown-offer" is not in the registry, so the
    // authenticated user is not a party → the relay is dropped (injection guard).
    const reject = { type: VOICE_NOTE_WS.REJECT, toUserId: ALICE, offerId: "unknown-offer" };
    await handleVoiceNoteWsMessage(BOB, "Bob", reject, deps);
    expect(sent.filter((s) => s.payload?.type === VOICE_NOTE_WS.REJECT)).toHaveLength(0);
    expect(markers).toHaveLength(0);
  });
});

describe("resolveOffer", () => {
  it("writes an 'accepted' marker after a registered offer; calling again is idempotent", async () => {
    const { deps, markers } = makeDeps();
    // Register the offer via OFFER message
    const offer = { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o2", durationSec: 15, sdp: "sdp-y" };
    await handleVoiceNoteWsMessage(ALICE, "Alice", offer, deps);

    // Resolve as the real recipient (BOB)
    await resolveOffer(deps, "o2", "accepted", BOB);
    expect(markers.filter((m) => m.content === "accepted")).toHaveLength(1);
    const m = markers.find((m) => m.content === "accepted");
    expect(m?.senderId).toBe(ALICE);
    expect(m?.receiverId).toBe(BOB);
    expect(m?.audioDuration).toBe(15);

    // Calling again is idempotent — no second marker
    await resolveOffer(deps, "o2", "accepted", BOB);
    expect(markers.filter((m) => m.content === "accepted")).toHaveLength(1);
  });

  it("writes NO marker when callerId is not the registered recipient (security case)", async () => {
    const { deps, markers } = makeDeps();
    // ALICE offers to BOB
    const offer = { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o3", durationSec: 5, sdp: "sdp-z" };
    await handleVoiceNoteWsMessage(ALICE, "Alice", offer, deps);

    // ALICE tries to resolve as themselves — ALICE is the sender, not the receiver
    await resolveOffer(deps, "o3", "accepted", ALICE);
    expect(markers).toHaveLength(0);
  });

  it("writes NO marker for an unknown offerId", async () => {
    const { deps, markers } = makeDeps();
    await resolveOffer(deps, "non-existent-offer", "missed", BOB);
    expect(markers).toHaveLength(0);
  });

  it("writes NO marker for an invalid outcome (unvalidated client input)", async () => {
    const { deps, markers } = makeDeps();
    await handleVoiceNoteWsMessage(ALICE, "Alice", { type: VOICE_NOTE_WS.OFFER, toUserId: BOB, offerId: "o4", durationSec: 7, sdp: "s" }, deps);
    // Bob is the real recipient, but the outcome string is not a valid VoiceNoteOutcome.
    await resolveOffer(deps, "o4", "hacked" as any, BOB);
    expect(markers).toHaveLength(0);
  });
});
