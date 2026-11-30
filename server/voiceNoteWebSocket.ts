// server/voiceNoteWebSocket.ts
// Relays voice-note signaling (SDP/ICE) peer-to-peer and writes the no-audio
// outcome marker. NO audio bytes pass through here — only signaling. Deps are
// injected so the unit test runs with no real ws/DB. Mirrors duelWebSocket.ts.

import { VOICE_NOTE_WS, VOICE_NOTE_MESSAGE_TYPE, VOICE_NOTE_OUTCOMES, isVoiceNoteWsType, type VoiceNoteOutcome } from "@shared/voiceNote";

export interface VoiceNoteMarker {
  senderId: string;
  receiverId: string;
  messageType: typeof VOICE_NOTE_MESSAGE_TYPE;
  content: VoiceNoteOutcome;
  audioDuration: number | null;
}

export interface VoiceNoteDeps {
  send: (userId: string, payload: unknown) => boolean;
  isOnline: (userId: string) => boolean;
  // isIgnored(subjectId, targetId): does `subjectId` ignore `targetId`?
  // Mirrors storage.isUserIgnored(receiverId, senderId).
  isIgnored: (subjectId: string, targetId: string) => Promise<boolean>;
  createMarker: (m: VoiceNoteMarker) => Promise<unknown>;
  getSender: (userId: string) => Promise<{ id: string; username: string }>;
  /** Phase-1 voice kill-switch: false ⇒ reject all signaling (fail closed). See spec §4a. */
  hasVoiceAccess: (userId: string) => boolean;
}

// ---------------------------------------------------------------------------
// Offer registry: server-authoritative record of in-flight offers so marker
// writes cannot be forged with client-supplied senderId/receiverId.
// Bounded to prevent unbounded growth in long-lived processes.
// ---------------------------------------------------------------------------
interface OfferEntry {
  senderId: string;
  receiverId: string;
  durationSec: number | null;
}

const offers = new Map<string, OfferEntry>();

function registerOffer(
  offerId: string,
  senderId: string,
  receiverId: string,
  durationSec: number | null,
): void {
  offers.set(offerId, { senderId, receiverId, durationSec });
  if (offers.size > 5000) {
    // Evict the oldest ~half by deleting keys from the beginning of insertion order.
    let toDelete = Math.floor(offers.size / 2);
    for (const key of offers.keys()) {
      offers.delete(key);
      if (--toDelete <= 0) break;
    }
  }
}

function lookupOffer(offerId: string): OfferEntry | undefined {
  return offers.get(offerId);
}

// A relay (answer/ice/cancel/reject) is authorized only when the offer is
// registered AND both the authenticated user and the relay target are its two
// parties. This stops a client from injecting signaling into an arbitrary online
// user's session with a forged `toUserId`/`offerId`.
function isParty(offerId: string, a: string, b: string): boolean {
  const offer = offers.get(offerId);
  if (!offer) return false;
  return (
    a !== b &&
    (a === offer.senderId || a === offer.receiverId) &&
    (b === offer.senderId || b === offer.receiverId)
  );
}

// ---------------------------------------------------------------------------
// Idempotency guard: one marker per resolved offerId for the offer's short life.
// Bounded so a long-lived process can't leak; offers resolve in well under a minute.
// ---------------------------------------------------------------------------
const resolvedOffers = new Set<string>();
function markResolved(offerId: string): boolean {
  if (resolvedOffers.has(offerId)) return false;
  resolvedOffers.add(offerId);
  if (resolvedOffers.size > 5000) {
    // Drop the oldest ~half by recreating from the tail of insertion order.
    const keep = Array.from(resolvedOffers).slice(-2500);
    resolvedOffers.clear();
    keep.forEach((id) => resolvedOffers.add(id));
  }
  return true;
}

/** Returns true if the message was a voice-note message (so the caller stops processing). */
export async function handleVoiceNoteWsMessage(
  userId: string,
  _username: string,
  message: any,
  deps: VoiceNoteDeps,
): Promise<boolean> {
  if (!isVoiceNoteWsType(message?.type)) return false;
  const { toUserId, offerId } = message;
  if (typeof toUserId !== "string" || typeof offerId !== "string") return true; // consumed but invalid

  // Phase-1 voice kill-switch. Voice ships disabled (no fiat-payment grantor yet), so
  // fail closed: appear unavailable and never register or relay any signaling. See spec §4a.
  if (!deps.hasVoiceAccess(userId)) {
    deps.send(userId, { type: VOICE_NOTE_WS.UNAVAILABLE, offerId, reason: "offline" });
    return true;
  }

  switch (message.type) {
    case VOICE_NOTE_WS.OFFER: {
      // Block-aware: if the recipient ignores the sender, appear unavailable
      // (don't leak the block) and never register or relay the offer.
      if (await deps.isIgnored(toUserId, userId)) {
        deps.send(userId, { type: VOICE_NOTE_WS.UNAVAILABLE, offerId, reason: "offline" });
        return true;
      }
      if (!deps.isOnline(toUserId)) {
        deps.send(userId, { type: VOICE_NOTE_WS.UNAVAILABLE, offerId, reason: "offline" });
        return true;
      }
      deps.send(toUserId, {
        type: VOICE_NOTE_WS.OFFER,
        fromUserId: userId,
        offerId,
        durationSec: message.durationSec,
        sdp: message.sdp,
      });
      // Register after relay so the entry only exists when the recipient is known-online.
      registerOffer(offerId, userId, toUserId, message.durationSec ?? null);
      return true;
    }
    case VOICE_NOTE_WS.ANSWER: {
      if (!isParty(offerId, userId, toUserId)) return true; // unauthorized relay — drop
      deps.send(toUserId, { type: VOICE_NOTE_WS.ANSWER, fromUserId: userId, offerId, sdp: message.sdp });
      return true;
    }
    case VOICE_NOTE_WS.ICE: {
      if (!isParty(offerId, userId, toUserId)) return true; // unauthorized relay — drop
      deps.send(toUserId, { type: VOICE_NOTE_WS.ICE, fromUserId: userId, offerId, candidate: message.candidate });
      return true;
    }
    case VOICE_NOTE_WS.CANCEL: {
      if (!isParty(offerId, userId, toUserId)) return true; // unauthorized relay — drop
      // Sender cancelled before accept → no marker (treated as never-sent, per spec §7).
      deps.send(toUserId, { type: VOICE_NOTE_WS.CANCEL, fromUserId: userId, offerId });
      return true;
    }
    case VOICE_NOTE_WS.REJECT: {
      // Receiver (userId) declined sender (toUserId). Authorize against the registry
      // first so a forged offerId/toUserId can't inject a reject into another session.
      if (!isParty(offerId, userId, toUserId)) return true; // unauthorized relay — drop
      // The markResolved guard is the outer idempotency barrier — it prevents the relay
      // (and any marker) from firing more than once, regardless of the offer registry state.
      // Security: only write a marker if the offer is in the registry AND the
      // authenticated user (userId) is the real recipient.
      if (markResolved(offerId)) {
        deps.send(toUserId, { type: VOICE_NOTE_WS.REJECT, fromUserId: userId, offerId });
        const offer = lookupOffer(offerId);
        if (offer && offer.receiverId === userId) {
          await writeMarker(deps, offer.senderId, offer.receiverId, "declined", offer.durationSec);
          offers.delete(offerId);
        }
        // If no matching offer (unknown offerId or wrong recipient), relay was already sent
        // above but no marker is written.
      }
      return true;
    }
    default:
      return true; // consumed unknown voiceNote subtype
  }
}

async function writeMarker(
  deps: VoiceNoteDeps,
  senderId: string,
  receiverId: string,
  outcome: VoiceNoteOutcome,
  audioDuration: number | null,
): Promise<void> {
  try {
    const sender = await deps.getSender(senderId);
    const marker = await deps.createMarker({
      senderId,
      receiverId,
      messageType: VOICE_NOTE_MESSAGE_TYPE,
      content: outcome,
      audioDuration,
    });
    const payload = { type: "newMessage", message: { ...(marker as object), sender } };
    deps.send(senderId, payload);
    deps.send(receiverId, payload);
  } catch (err) {
    console.error("voice-note marker write failed", err);
  }
}

// Exposed so the COMPLETE/MISSED terminal markers (driven by the answer/ice/
// completion path in routes.ts) can be written with the same idempotency guard.
// `callerId` must match the registered receiverId; otherwise no marker is written.
export async function resolveOffer(
  deps: VoiceNoteDeps,
  offerId: string,
  outcome: VoiceNoteOutcome,
  callerId: string,
): Promise<void> {
  if (!VOICE_NOTE_OUTCOMES.includes(outcome)) return; // reject an unvalidated client outcome
  const offer = lookupOffer(offerId);
  if (!offer) return; // no registry entry — unknown offer
  if (offer.receiverId !== callerId) return; // caller is not the real recipient
  if (markResolved(offerId)) {
    await writeMarker(deps, offer.senderId, offer.receiverId, outcome, offer.durationSec);
    offers.delete(offerId);
  }
}

// Test-only: reset the idempotency guard and offer registry between cases.
export function __resetResolvedOffers(): void {
  resolvedOffers.clear();
  offers.clear();
}
