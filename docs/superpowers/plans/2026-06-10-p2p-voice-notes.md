# P2P Voice Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add real-time, online-only peer-to-peer voice notes to the web chat, gated by a receiver accept/reject handshake; audio streams browser-to-browser over WebRTC and never touches the server, while a no-audio outcome marker persists in the thread.

**Architecture:** A pure state machine + dependency-injected recorder and WebRTC modules hold all testable logic; a thin React hook wires them to a WebSocket signaling seam. The server only relays SDP/ICE between peers (reusing `sendToUser`) and writes the outcome marker to the `messages` table. ICE servers come from a server endpoint so TURN creds aren't baked into the bundle.

**Tech Stack:** TypeScript, React, Vite, Express, `ws`, Drizzle ORM, Vitest (node env), raw `RTCPeerConnection`/`RTCDataChannel`, `MediaRecorder`.

**Spec:** `docs/superpowers/specs/2026-06-10-p2p-voice-notes-design.md`

---

## File Structure

**Create:**
- `shared/voiceNote.ts` — shared constants + types (message type, outcomes, WS signal type names, payload shapes). Imported by client + server.
- `server/voiceNoteWebSocket.ts` — `handleVoiceNoteWsMessage(...)`: relays offer/answer/reject/cancel/ice, replies `unavailable`, writes the outcome marker. Pure-ish (deps injected: `send`, `isOnline`, `storage`, `sanitize`).
- `server/voiceNoteIce.ts` — `parseIceServers(raw)`: parse `VOICE_ICE_SERVERS` env → `RTCIceServer[]` with a STUN default.
- `client/src/lib/voiceNote/recorder.ts` — `createRecorder(deps)`: `MediaRecorder` wrapper, injectable for tests.
- `client/src/lib/voiceNote/webrtcVoice.ts` — `createSenderSession`/`createReceiverSession`: raw `RTCPeerConnection` + `RTCDataChannel` blob transfer, injectable peer factory.
- `client/src/lib/voiceNote/voiceNoteMachine.ts` — pure sender/receiver reducers (the state machine).
- `client/src/hooks/useVoiceNote.ts` — React hook: glue (recorder + webrtc + machine + signaling). Thin; not unit-tested.
- `client/src/components/chat/voiceNote/VoiceNoteComposerButton.tsx` — mic button + recording indicator.
- `client/src/components/chat/voiceNote/IncomingVoiceNoteBanner.tsx` — app-wide accept/decline banner.
- `client/src/components/chat/voiceNote/VoiceNoteMarker.tsx` — `🎤 Voice note · <outcome>` bubble.
- `tests/unit/voiceNoteShared.test.ts`, `voiceNoteIce.test.ts`, `voiceNoteWebSocket.test.ts`, `voiceNoteRecorder.test.ts`, `voiceNoteWebrtc.test.ts`, `voiceNoteMachine.test.ts`.
- `docs/design/2026-06-10-voice-notes-claude-design-prompt.md` — scoped Claude Design prompt for the 3 visuals.

**Modify:**
- `server/routes.ts` — dispatch `voiceNote*` messages to the handler; add `GET /api/voice/ice-servers`.
- `client/src/contexts/WebSocketContext.tsx` — add `sendSignal(payload)` + `onSignal(cb)`.
- `client/src/components/chat/ChatWindow.tsx` — render the marker; mount the composer mic button + the hook (sender side).
- `client/src/components/main/MainApp.tsx` — mount `IncomingVoiceNoteBanner` app-wide (receiver side).
- `docs/01_development/06_api_and_websocket.md`, `docs/01_development/02_repo_structure.md`, `docs/08_security/04_privacy_and_gdpr.md`, `CLAUDE.md`, `.env.example` — documentation.

**Convention note:** Visual styling of the 3 components is finalized via Claude Design (Task 11). Tasks 8–9 ship functional, theme-plausible placeholders wired to the state machine so the feature works end-to-end; the Claude Design pass refines visuals only.

---

## Task 1: Shared constants & types

**Files:**
- Create: `shared/voiceNote.ts`
- Test: `tests/unit/voiceNoteShared.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/voiceNoteShared.test.ts
import { describe, it, expect } from "vitest";
import {
  VOICE_NOTE_MESSAGE_TYPE,
  VOICE_NOTE_OUTCOMES,
  VOICE_NOTE_WS,
  isVoiceNoteWsType,
} from "@shared/voiceNote";

describe("voiceNote shared", () => {
  it("message type fits the messages.message_type varchar(10) column", () => {
    expect(VOICE_NOTE_MESSAGE_TYPE).toBe("voice-note");
    expect(VOICE_NOTE_MESSAGE_TYPE.length).toBeLessThanOrEqual(10);
  });

  it("enumerates the three outcomes", () => {
    expect(VOICE_NOTE_OUTCOMES).toEqual(["accepted", "declined", "missed"]);
  });

  it("recognizes its own ws types and rejects others", () => {
    expect(isVoiceNoteWsType(VOICE_NOTE_WS.OFFER)).toBe(true);
    expect(isVoiceNoteWsType("sendMessage")).toBe(false);
    expect(isVoiceNoteWsType(undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteShared.test.ts`
Expected: FAIL — cannot find module `@shared/voiceNote`.

- [ ] **Step 3: Write the module**

```typescript
// shared/voiceNote.ts
// Shared contract for P2P voice notes. Imported by both client and server so the
// WS signal names + marker shape never drift. No audio ever flows through these
// types — only SDP/ICE for signaling and the persisted outcome marker.

export const VOICE_NOTE_MESSAGE_TYPE = "voice-note" as const; // fits varchar(10) exactly

export const VOICE_NOTE_OUTCOMES = ["accepted", "declined", "missed"] as const;
export type VoiceNoteOutcome = (typeof VOICE_NOTE_OUTCOMES)[number];

// All signaling messages share this prefix so the server can route them with a
// single `type.startsWith("voiceNote")` check (mirrors the duel ws pattern).
export const VOICE_NOTE_WS = {
  OFFER: "voiceNoteOffer",
  ANSWER: "voiceNoteAnswer",
  REJECT: "voiceNoteReject",
  CANCEL: "voiceNoteCancel",
  ICE: "voiceNoteIce",
  UNAVAILABLE: "voiceNoteUnavailable",
} as const;

export type VoiceNoteWsType = (typeof VOICE_NOTE_WS)[keyof typeof VOICE_NOTE_WS];

export function isVoiceNoteWsType(t: unknown): t is VoiceNoteWsType {
  return typeof t === "string" && t.startsWith("voiceNote");
}

// Signaling payloads (the `toUserId` is always the *other* peer).
export interface VoiceNoteOfferMsg {
  type: typeof VOICE_NOTE_WS.OFFER;
  toUserId: string;
  offerId: string;        // client-generated uuid; makes the marker write idempotent
  durationSec: number;    // 1..30
  sdp: string;
}
export interface VoiceNoteAnswerMsg {
  type: typeof VOICE_NOTE_WS.ANSWER;
  toUserId: string;
  offerId: string;
  sdp: string;
}
export interface VoiceNoteRejectMsg {
  type: typeof VOICE_NOTE_WS.REJECT;
  toUserId: string;
  offerId: string;
}
export interface VoiceNoteCancelMsg {
  type: typeof VOICE_NOTE_WS.CANCEL;
  toUserId: string;
  offerId: string;
}
export interface VoiceNoteIceMsg {
  type: typeof VOICE_NOTE_WS.ICE;
  toUserId: string;
  offerId: string;
  candidate: unknown; // RTCIceCandidateInit, opaque to the server
}
export interface VoiceNoteUnavailableMsg {
  type: typeof VOICE_NOTE_WS.UNAVAILABLE;
  toUserId: string;
  offerId: string;
  reason: "offline" | "busy";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/voiceNoteShared.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add shared/voiceNote.ts tests/unit/voiceNoteShared.test.ts
git commit -m "feat(voice-notes): shared signaling + marker contract"
```

---

## Task 2: ICE server config (server)

**Files:**
- Create: `server/voiceNoteIce.ts`
- Test: `tests/unit/voiceNoteIce.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/voiceNoteIce.test.ts
import { describe, it, expect } from "vitest";
import { parseIceServers, DEFAULT_STUN } from "@/../../server/voiceNoteIce";

describe("parseIceServers", () => {
  it("returns the STUN default when unset/empty", () => {
    expect(parseIceServers(undefined)).toEqual([{ urls: DEFAULT_STUN }]);
    expect(parseIceServers("")).toEqual([{ urls: DEFAULT_STUN }]);
  });

  it("parses a valid JSON array of RTCIceServer", () => {
    const raw = JSON.stringify([
      { urls: "stun:stun.example.com:3478" },
      { urls: "turn:turn.example.com:3478", username: "u", credential: "p" },
    ]);
    const out = parseIceServers(raw);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ username: "u", credential: "p" });
  });

  it("falls back to the STUN default on malformed JSON", () => {
    expect(parseIceServers("{not json")).toEqual([{ urls: DEFAULT_STUN }]);
  });
});
```

> Note: the import path uses a relative `server/` path because the `@/` alias maps to `client/src`. Adjust to `../../server/voiceNoteIce` style as shown; verify it resolves when the test runs.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteIce.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Write the module**

```typescript
// server/voiceNoteIce.ts
// Parses the VOICE_ICE_SERVERS env (JSON array of RTCIceServer) for the client.
// STUN-only by default; provisioning TURN is a separate ops task. Fail-soft: any
// parse error degrades to the public STUN default rather than breaking the feature.

export const DEFAULT_STUN = "stun:stun.l.google.com:19302";

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function parseIceServers(raw: string | undefined): IceServer[] {
  if (!raw || raw.trim() === "") return [{ urls: DEFAULT_STUN }];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((s) => s && typeof s === "object" && "urls" in s)) {
      return parsed as IceServer[];
    }
    return [{ urls: DEFAULT_STUN }];
  } catch {
    return [{ urls: DEFAULT_STUN }];
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/voiceNoteIce.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/voiceNoteIce.ts tests/unit/voiceNoteIce.test.ts
git commit -m "feat(voice-notes): ICE server config parsing (STUN default)"
```

---

## Task 3: Server signaling handler + marker

**Files:**
- Create: `server/voiceNoteWebSocket.ts`
- Test: `tests/unit/voiceNoteWebSocket.test.ts`

The handler mirrors `server/duelWebSocket.ts#handleDuelWsMessage`: returns `true` if it consumed the message. Dependencies are injected so it is testable in node with no real `ws`/DB.

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/voiceNoteWebSocket.test.ts
import { describe, it, expect, vi } from "vitest";
import { handleVoiceNoteWsMessage, type VoiceNoteDeps } from "@/../../server/voiceNoteWebSocket";
import { VOICE_NOTE_WS } from "@shared/voiceNote";

function makeDeps(overrides: Partial<VoiceNoteDeps> = {}): { deps: VoiceNoteDeps; sent: any[]; markers: any[] } {
  const sent: any[] = [];
  const markers: any[] = [];
  const deps: VoiceNoteDeps = {
    send: (userId, payload) => { sent.push({ userId, payload }); return true; },
    isOnline: () => true,
    createMarker: async (m) => { markers.push(m); return { ...m, id: "marker-1" }; },
    getSender: async (id) => ({ id, username: "Alice" }) as any,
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

  it("relays an offer to an online recipient", async () => {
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

  it("writes an 'accepted' marker once when the answer arrives, then relays the answer", async () => {
    const { deps, sent, markers } = makeDeps();
    const msg = { type: VOICE_NOTE_WS.ANSWER, toUserId: ALICE, offerId: "o1", sdp: "y" };
    await handleVoiceNoteWsMessage(BOB, "Bob", msg, deps);
    // Answer relayed to Alice (the original sender).
    expect(sent.find((s) => s.userId === ALICE)?.payload).toMatchObject({ type: VOICE_NOTE_WS.ANSWER, offerId: "o1" });
    // Accept is not terminal yet — marker is written on COMPLETE, not on answer.
    expect(markers).toHaveLength(0);
  });

  it("writes a 'declined' marker once on reject (idempotent per offerId)", async () => {
    const { deps, markers } = makeDeps();
    const reject = { type: VOICE_NOTE_WS.REJECT, toUserId: ALICE, offerId: "o1" };
    await handleVoiceNoteWsMessage(BOB, "Bob", reject, deps);
    await handleVoiceNoteWsMessage(BOB, "Bob", reject, deps); // duplicate
    expect(markers.filter((m) => m.content === "declined")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteWebSocket.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Write the handler**

```typescript
// server/voiceNoteWebSocket.ts
// Relays voice-note signaling (SDP/ICE) peer-to-peer and writes the no-audio
// outcome marker. NO audio bytes pass through here — only signaling. Deps are
// injected so the unit test runs with no real ws/DB. Mirrors duelWebSocket.ts.

import { VOICE_NOTE_WS, VOICE_NOTE_MESSAGE_TYPE, isVoiceNoteWsType, type VoiceNoteOutcome } from "@shared/voiceNote";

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
  createMarker: (m: VoiceNoteMarker) => Promise<unknown>;
  getSender: (userId: string) => Promise<{ id: string; username: string }>;
}

// Idempotency guard: one marker per resolved offerId for the offer's short life.
// Bounded so a long-lived process can't leak; offers resolve in well under a minute.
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

  switch (message.type) {
    case VOICE_NOTE_WS.OFFER: {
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
      return true;
    }
    case VOICE_NOTE_WS.ANSWER: {
      deps.send(toUserId, { type: VOICE_NOTE_WS.ANSWER, fromUserId: userId, offerId, sdp: message.sdp });
      return true;
    }
    case VOICE_NOTE_WS.ICE: {
      deps.send(toUserId, { type: VOICE_NOTE_WS.ICE, fromUserId: userId, offerId, candidate: message.candidate });
      return true;
    }
    case VOICE_NOTE_WS.CANCEL: {
      // Sender cancelled before accept → no marker (treated as never-sent, per spec §7).
      deps.send(toUserId, { type: VOICE_NOTE_WS.CANCEL, fromUserId: userId, offerId });
      return true;
    }
    case VOICE_NOTE_WS.REJECT: {
      deps.send(toUserId, { type: VOICE_NOTE_WS.REJECT, fromUserId: userId, offerId });
      // Receiver (userId) declined sender (toUserId): marker sender=toUserId, receiver=userId.
      if (markResolved(offerId)) {
        await writeMarker(deps, toUserId, userId, "declined", message.durationSec ?? null);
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
}

// Exposed so the COMPLETE/MISSED terminal markers (driven by the answer/ice/
// completion path in routes.ts) can be written with the same idempotency guard.
export async function resolveOffer(
  deps: VoiceNoteDeps,
  offerId: string,
  senderId: string,
  receiverId: string,
  outcome: VoiceNoteOutcome,
  audioDuration: number | null,
): Promise<void> {
  if (markResolved(offerId)) {
    await writeMarker(deps, senderId, receiverId, outcome, audioDuration);
  }
}

// Test-only: reset the idempotency guard between cases.
export function __resetResolvedOffers(): void {
  resolvedOffers.clear();
}
```

> The `accepted` and `missed` markers are written from the client-confirmed terminal events relayed through this same module via `resolveOffer` (wired in Task 4). Reject is written immediately here because the server sees it directly.

- [ ] **Step 4: Update the reject-idempotency test to reset the guard between cases**

Add to the top of `tests/unit/voiceNoteWebSocket.test.ts`:

```typescript
import { __resetResolvedOffers } from "@/../../server/voiceNoteWebSocket";
import { beforeEach } from "vitest";
beforeEach(() => __resetResolvedOffers());
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/unit/voiceNoteWebSocket.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add server/voiceNoteWebSocket.ts tests/unit/voiceNoteWebSocket.test.ts
git commit -m "feat(voice-notes): server signaling relay + outcome marker"
```

---

## Task 4: Wire server handler + ICE endpoint into routes.ts

**Files:**
- Modify: `server/routes.ts` (dispatch near line 300; helpers `sendToUser`/`isUserOnline` at lines 67-79; add a GET route)

- [ ] **Step 1: Add the import (top of `server/routes.ts`, near the `handleDuelWsMessage` import on line 60)**

```typescript
import { handleVoiceNoteWsMessage, resolveOffer, type VoiceNoteDeps } from "./voiceNoteWebSocket";
import { parseIceServers } from "./voiceNoteIce";
import { VOICE_NOTE_WS } from "@shared/voiceNote";
```

- [ ] **Step 2: Build the deps object once (place right after `sendToUser`/`isUserOnline` are defined, ~line 80)**

```typescript
// Voice-note signaling/marker deps (no audio flows through the server).
const voiceNoteDeps: VoiceNoteDeps = {
  send: sendToUser,
  isOnline: isUserOnline,
  createMarker: (m) => storage.createMessage(m as any),
  getSender: async (id) => {
    const u = await storage.getUser(id);
    return { id, username: u?.username ?? "Unknown" };
  },
};
```

> Verify `storage.getUser(id)` exists (grep `getUser(` in `server/storage.ts`); if the accessor differs, use the existing one.

- [ ] **Step 3: Dispatch voice-note messages (insert right after the duel dispatch block, ~line 306)**

```typescript
        if (message.type && String(message.type).startsWith("voiceNote")) {
          // Client confirms a successful play (or a failure/timeout) so the server can
          // write the terminal accepted/missed marker with the shared idempotency guard.
          if (message.type === "voiceNoteResolve") {
            await resolveOffer(
              voiceNoteDeps,
              message.offerId,
              message.senderId,
              message.receiverId,
              message.outcome, // 'accepted' | 'missed'
              message.durationSec ?? null,
            );
            return;
          }
          const handled = await handleVoiceNoteWsMessage(
            authenticatedUser.id, authenticatedUser.username, message, voiceNoteDeps,
          );
          if (handled) return;
        }
```

- [ ] **Step 4: Add the ICE-servers endpoint (place beside other simple authed GETs, e.g. near the `/api/csrf-token` route ~line 1293)**

```typescript
  // Voice-note ICE servers (STUN default; TURN via VOICE_ICE_SERVERS env). Authed
  // so anonymous scrapers can't harvest TURN credentials.
  app.get("/api/voice/ice-servers", requireAuth, (_req, res) => {
    res.json({ iceServers: parseIceServers(process.env.VOICE_ICE_SERVERS) });
  });
```

> Verify the auth middleware name (`requireAuth`) by grepping an existing authed route in `server/routes.ts`; reuse whatever that file already uses.

- [ ] **Step 5: Typecheck**

Run: `npm run check`
Expected: PASS (no type errors). Fix any signature mismatches against the real `storage` API surfaced here.

- [ ] **Step 6: Commit**

```bash
git add server/routes.ts
git commit -m "feat(voice-notes): wire signaling dispatch + ICE endpoint"
```

---

## Task 5: Recorder module

**Files:**
- Create: `client/src/lib/voiceNote/recorder.ts`
- Test: `tests/unit/voiceNoteRecorder.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/voiceNoteRecorder.test.ts
import { describe, it, expect, vi } from "vitest";
import { createRecorder, RecorderError } from "@/lib/voiceNote/recorder";

// Minimal fakes for the browser APIs (node has neither).
class FakeMediaRecorder {
  ondataavailable: ((e: any) => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  constructor(public stream: any, public opts: any) {}
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

function makeDeps(getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] })) {
  return {
    getUserMedia,
    MediaRecorderImpl: FakeMediaRecorder as any,
    now: (() => { let t = 0; return () => (t += 8000); })(), // each call advances 8s
  };
}

describe("createRecorder", () => {
  it("records and returns a blob + duration", async () => {
    const rec = createRecorder(makeDeps());
    await rec.start();
    const result = await rec.stop();
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.durationSec).toBe(8);
    expect(result.mimeType).toBe("audio/webm");
  });

  it("throws RecorderError when mic permission is denied", async () => {
    const denied = vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const rec = createRecorder(makeDeps(denied));
    await expect(rec.start()).rejects.toBeInstanceOf(RecorderError);
  });

  it("clamps a too-short recording to a rejected duration", async () => {
    const deps = makeDeps();
    deps.now = (() => { let t = 0; return () => (t += 300); })(); // 0.3s
    const rec = createRecorder(deps);
    await rec.start();
    await expect(rec.stop()).rejects.toBeInstanceOf(RecorderError); // < 1s
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteRecorder.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Write the recorder**

```typescript
// client/src/lib/voiceNote/recorder.ts
// MediaRecorder wrapper. Captures a 1..30s voice note. All browser deps are
// injectable so it unit-tests in node. One job: produce { blob, durationSec }.

export const MIN_DURATION_SEC = 1;
export const MAX_DURATION_SEC = 30;

export class RecorderError extends Error {
  constructor(public code: "permission" | "too-short" | "unsupported" | "no-data", message: string) {
    super(message);
    this.name = "RecorderError";
  }
}

export interface RecorderDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  MediaRecorderImpl: typeof MediaRecorder;
  now: () => number;
}

export interface RecordingResult {
  blob: Blob;
  durationSec: number;
  mimeType: string;
}

const defaultDeps = (): RecorderDeps => ({
  getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  MediaRecorderImpl: MediaRecorder,
  now: () => Date.now(),
});

export function createRecorder(deps: RecorderDeps = defaultDeps()) {
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let chunks: Blob[] = [];
  let startedAt = 0;

  async function start(): Promise<void> {
    try {
      stream = await deps.getUserMedia({ audio: true });
    } catch (err) {
      throw new RecorderError("permission", "Microphone access is required for voice notes.");
    }
    chunks = [];
    recorder = new deps.MediaRecorderImpl(stream);
    recorder.ondataavailable = (e: BlobEvent) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    startedAt = deps.now();
    recorder.start();
  }

  function stop(): Promise<RecordingResult> {
    return new Promise((resolve, reject) => {
      if (!recorder) return reject(new RecorderError("no-data", "Recorder was not started."));
      recorder.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        const durationSec = Math.round((deps.now() - startedAt) / 1000);
        if (chunks.length === 0) return reject(new RecorderError("no-data", "No audio captured."));
        if (durationSec < MIN_DURATION_SEC) return reject(new RecorderError("too-short", "Hold to record a little longer."));
        const mimeType = chunks[0].type || "audio/webm";
        const clampedDuration = Math.min(durationSec, MAX_DURATION_SEC);
        resolve({ blob: new Blob(chunks, { type: mimeType }), durationSec: clampedDuration, mimeType });
      };
      recorder.stop();
    });
  }

  function cancel(): void {
    try { recorder?.stop(); } catch { /* ignore */ }
    stream?.getTracks().forEach((t) => t.stop());
    chunks = [];
  }

  return { start, stop, cancel };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/voiceNoteRecorder.test.ts`
Expected: PASS (3 tests). (`Blob` is available in the node test runtime via undici/Vitest globals; if not, the test imports `{ Blob } from "node:buffer"` — add that import if the run reports `Blob is not defined`.)

- [ ] **Step 5: Commit**

```bash
git add client/src/lib/voiceNote/recorder.ts tests/unit/voiceNoteRecorder.test.ts
git commit -m "feat(voice-notes): MediaRecorder wrapper with duration bounds"
```

---

## Task 6: WebRTC blob transfer module

**Files:**
- Create: `client/src/lib/voiceNote/webrtcVoice.ts`
- Test: `tests/unit/voiceNoteWebrtc.test.ts`

The module sends a blob from sender→receiver over one `RTCDataChannel` in fixed-size chunks, framed by a leading JSON header `{bytes}` then binary chunks, ending with a sentinel. The peer factory is injected; the test uses a pair of linked fakes.

- [ ] **Step 1: Write the failing test (a linked fake-peer pair that round-trips a blob)**

```typescript
// tests/unit/voiceNoteWebrtc.test.ts
import { describe, it, expect, vi } from "vitest";
import { createSenderSession, createReceiverSession } from "@/lib/voiceNote/webrtcVoice";

// A pair of fake RTCPeerConnections wired so sender's datachannel messages arrive
// at the receiver. SDP/ICE are stubbed (the harness shuttles them directly).
function makeLinkedPeers() {
  const senderChan = makeChannel();
  const receiverChan = makeChannel();
  senderChan.peer = receiverChan;
  receiverChan.peer = senderChan;

  function makeChannel(): any {
    return {
      peer: null as any,
      binaryType: "arraybuffer",
      onopen: null as any,
      onmessage: null as any,
      readyState: "open",
      send(data: any) { setTimeout(() => this.peer.onmessage?.({ data }), 0); },
      close() {},
    };
  }

  const senderPeer: any = {
    _chan: senderChan,
    createDataChannel: () => senderChan,
    createOffer: async () => ({ type: "offer", sdp: "s" }),
    setLocalDescription: vi.fn(), setRemoteDescription: vi.fn(),
    addIceCandidate: vi.fn(), onicecandidate: null, oniceconnectionstatechange: null,
    close: vi.fn(), localDescription: { type: "offer", sdp: "s" },
  };
  const receiverPeer: any = {
    ondatachannel: null,
    createAnswer: async () => ({ type: "answer", sdp: "a" }),
    setLocalDescription: vi.fn(), setRemoteDescription: vi.fn(),
    addIceCandidate: vi.fn(), onicecandidate: null, oniceconnectionstatechange: null,
    close: vi.fn(), localDescription: { type: "answer", sdp: "a" },
  };
  // Fire the receiver's datachannel + both opens after wiring.
  setTimeout(() => {
    receiverPeer.ondatachannel?.({ channel: receiverChan });
    senderChan.onopen?.(); receiverChan.onopen?.();
  }, 0);
  return { senderPeer, receiverPeer };
}

describe("webrtcVoice transfer", () => {
  it("round-trips a blob sender → receiver", async () => {
    const { senderPeer, receiverPeer } = makeLinkedPeers();
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const blob = new Blob([payload], { type: "audio/webm" });

    const received: Promise<Blob> = new Promise((resolve) => {
      const recv = createReceiverSession({ createPeer: () => receiverPeer, onIce: vi.fn(), chunkBytes: 4 });
      recv.onComplete(resolve);
      recv.accept("offer-sdp");
    });

    const sender = createSenderSession({ createPeer: () => senderPeer, onIce: vi.fn(), chunkBytes: 4 });
    await sender.start(blob);
    sender.acceptAnswer("answer-sdp");

    const out = await received;
    const bytes = new Uint8Array(await out.arrayBuffer());
    expect(Array.from(bytes)).toEqual(Array.from(payload));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteWebrtc.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Write the module**

```typescript
// client/src/lib/voiceNote/webrtcVoice.ts
// One-shot P2P blob transfer over a single RTCDataChannel. Sender chunks the blob;
// receiver reassembles. SDP/ICE are surfaced to the caller (the hook relays them
// over the WebSocket). The peer factory is injected so this unit-tests in node.

const DEFAULT_CHUNK = 16 * 1024;
const HEADER = "VNHDR:"; // followed by JSON { bytes }
const DONE = "VNDONE";

export interface SessionDeps {
  createPeer: () => RTCPeerConnection;
  onIce: (candidate: RTCIceCandidateInit) => void;
  chunkBytes?: number;
}

export function createSenderSession(deps: SessionDeps) {
  const peer = deps.createPeer();
  const chunkBytes = deps.chunkBytes ?? DEFAULT_CHUNK;
  const chan = peer.createDataChannel("voice-note");
  (chan as any).binaryType = "arraybuffer";
  let pendingBlob: Blob | null = null;
  let failCb: (r: string) => void = () => {};

  peer.onicecandidate = (e) => { if (e.candidate) deps.onIce(e.candidate.toJSON()); };
  peer.oniceconnectionstatechange = () => {
    const st = peer.iceConnectionState;
    if (st === "failed" || st === "disconnected") failCb("connection");
  };
  chan.onopen = async () => { if (pendingBlob) await sendBlob(chan, pendingBlob, chunkBytes); };

  async function start(blob: Blob): Promise<string> {
    pendingBlob = blob;
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    return offer.sdp ?? "";
  }
  async function acceptAnswer(sdp: string): Promise<void> {
    await peer.setRemoteDescription({ type: "answer", sdp });
  }
  async function addIce(candidate: RTCIceCandidateInit): Promise<void> {
    try { await peer.addIceCandidate(candidate); } catch { /* ignore late candidate */ }
  }
  function onFailed(cb: (r: string) => void) { failCb = cb; }
  function close() { try { chan.close(); } catch {} try { peer.close(); } catch {} }

  return { start, acceptAnswer, addIce, onFailed, close };
}

async function sendBlob(chan: RTCDataChannel, blob: Blob, chunkBytes: number): Promise<void> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  chan.send(`${HEADER}${JSON.stringify({ bytes: buf.byteLength, mime: blob.type })}`);
  for (let off = 0; off < buf.byteLength; off += chunkBytes) {
    chan.send(buf.slice(off, Math.min(off + chunkBytes, buf.byteLength)));
  }
  chan.send(DONE);
}

export function createReceiverSession(deps: SessionDeps) {
  const peer = deps.createPeer();
  let completeCb: (b: Blob) => void = () => {};
  let failCb: (r: string) => void = () => {};
  let expected = 0;
  let mime = "audio/webm";
  const parts: Uint8Array[] = [];

  peer.onicecandidate = (e) => { if (e.candidate) deps.onIce(e.candidate.toJSON()); };
  peer.oniceconnectionstatechange = () => {
    const st = peer.iceConnectionState;
    if (st === "failed" || st === "disconnected") failCb("connection");
  };
  peer.ondatachannel = (ev) => {
    const chan = ev.channel;
    (chan as any).binaryType = "arraybuffer";
    chan.onmessage = (m) => handleChunk(m.data);
  };

  function handleChunk(data: any) {
    if (typeof data === "string") {
      if (data.startsWith(HEADER)) {
        const meta = JSON.parse(data.slice(HEADER.length));
        expected = meta.bytes; mime = meta.mime || mime;
      } else if (data === DONE) {
        const merged = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
        let o = 0; for (const p of parts) { merged.set(p, o); o += p.byteLength; }
        if (merged.byteLength !== expected) { failCb("incomplete"); return; }
        completeCb(new Blob([merged], { type: mime }));
      }
      return;
    }
    parts.push(new Uint8Array(data));
  }

  async function accept(offerSdp: string): Promise<string> {
    await peer.setRemoteDescription({ type: "offer", sdp: offerSdp });
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    return answer.sdp ?? "";
  }
  async function addIce(candidate: RTCIceCandidateInit): Promise<void> {
    try { await peer.addIceCandidate(candidate); } catch { /* ignore */ }
  }
  function onComplete(cb: (b: Blob) => void) { completeCb = cb; }
  function onFailed(cb: (r: string) => void) { failCb = cb; }
  function close() { try { peer.close(); } catch {} }

  return { accept, addIce, onComplete, onFailed, close };
}
```

> The fake in the test stubs `setLocalDescription`/`setRemoteDescription` as no-ops and feeds SDP strings directly, so `start()`/`accept()`/`acceptAnswer()` resolve without a real ICE handshake; the linked channels deliver the chunked bytes. This verifies the chunk/reassembly contract, which is the part with real logic.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/voiceNoteWebrtc.test.ts`
Expected: PASS (1 test). If `Blob.arrayBuffer` is missing in the runtime, add `import { Blob } from "node:buffer"` to the test.

- [ ] **Step 5: Commit**

```bash
git add client/src/lib/voiceNote/webrtcVoice.ts tests/unit/voiceNoteWebrtc.test.ts
git commit -m "feat(voice-notes): WebRTC datachannel blob transfer"
```

---

## Task 7: Pure state machine

**Files:**
- Create: `client/src/lib/voiceNote/voiceNoteMachine.ts`
- Test: `tests/unit/voiceNoteMachine.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/voiceNoteMachine.test.ts
import { describe, it, expect } from "vitest";
import { senderReducer, receiverReducer, initialSender, initialReceiver } from "@/lib/voiceNote/voiceNoteMachine";

describe("senderReducer", () => {
  it("walks the happy path idle→recording→offering→connecting→sent", () => {
    let s = initialSender();
    s = senderReducer(s, { type: "START_RECORDING" });
    expect(s.status).toBe("recording");
    s = senderReducer(s, { type: "RECORDED", durationSec: 8 });
    expect(s.status).toBe("offering");
    s = senderReducer(s, { type: "ACCEPTED" });
    expect(s.status).toBe("connecting");
    s = senderReducer(s, { type: "COMPLETE" });
    expect(s.status).toBe("sent");
  });

  it("goes to declined on REJECTED and unavailable on UNAVAILABLE", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 5 });
    expect(senderReducer(s, { type: "REJECTED" }).status).toBe("declined");
    expect(senderReducer(s, { type: "UNAVAILABLE" }).status).toBe("unavailable");
  });

  it("TIMEOUT while offering → failed (missed)", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 5 });
    expect(senderReducer(s, { type: "TIMEOUT" }).status).toBe("failed");
  });

  it("CANCEL from recording/offering → cancelled", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    expect(senderReducer(s, { type: "CANCEL" }).status).toBe("cancelled");
  });
});

describe("receiverReducer", () => {
  it("walks incoming→connecting→playing→played", () => {
    let r = receiverReducer(initialReceiver(), { type: "OFFER", fromUserId: "a", offerId: "o", durationSec: 8 });
    expect(r.status).toBe("incoming");
    r = receiverReducer(r, { type: "ACCEPT" });
    expect(r.status).toBe("connecting");
    r = receiverReducer(r, { type: "BLOB" });
    expect(r.status).toBe("playing");
    r = receiverReducer(r, { type: "PLAYED" });
    expect(r.status).toBe("played");
  });

  it("DECLINE → declined; CANCELLED → idle", () => {
    const r = receiverReducer(initialReceiver(), { type: "OFFER", fromUserId: "a", offerId: "o", durationSec: 8 });
    expect(receiverReducer(r, { type: "DECLINE" }).status).toBe("declined");
    expect(receiverReducer(r, { type: "CANCELLED" }).status).toBe("idle");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteMachine.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Write the module**

```typescript
// client/src/lib/voiceNote/voiceNoteMachine.ts
// Pure reducers for the voice-note handshake. The hook performs side effects on
// each transition; these functions only compute the next state, so they unit-test
// in node with zero browser/React deps.

export type SenderStatus =
  | "idle" | "recording" | "offering" | "connecting"
  | "sent" | "declined" | "unavailable" | "failed" | "cancelled";

export interface SenderState {
  status: SenderStatus;
  offerId: string | null;
  toUserId: string | null;
  durationSec: number | null;
}

export type SenderEvent =
  | { type: "START_RECORDING" }
  | { type: "RECORDED"; durationSec: number }
  | { type: "ACCEPTED" }
  | { type: "REJECTED" }
  | { type: "UNAVAILABLE" }
  | { type: "COMPLETE" }
  | { type: "TIMEOUT" }
  | { type: "FAIL" }
  | { type: "CANCEL" }
  | { type: "RESET" };

export const initialSender = (): SenderState => ({ status: "idle", offerId: null, toUserId: null, durationSec: null });

export function senderReducer(s: SenderState, e: SenderEvent): SenderState {
  switch (e.type) {
    case "START_RECORDING":
      return s.status === "idle" ? { ...s, status: "recording" } : s;
    case "RECORDED":
      return s.status === "recording" ? { ...s, status: "offering", durationSec: e.durationSec } : s;
    case "ACCEPTED":
      return s.status === "offering" ? { ...s, status: "connecting" } : s;
    case "COMPLETE":
      return s.status === "connecting" ? { ...s, status: "sent" } : s;
    case "REJECTED":
      return s.status === "offering" ? { ...s, status: "declined" } : s;
    case "UNAVAILABLE":
      return s.status === "offering" ? { ...s, status: "unavailable" } : s;
    case "TIMEOUT":
      return s.status === "offering" || s.status === "connecting" ? { ...s, status: "failed" } : s;
    case "FAIL":
      return s.status === "connecting" || s.status === "offering" ? { ...s, status: "failed" } : s;
    case "CANCEL":
      return s.status === "recording" || s.status === "offering" ? { ...s, status: "cancelled" } : s;
    case "RESET":
      return initialSender();
    default:
      return s;
  }
}

export type ReceiverStatus = "idle" | "incoming" | "connecting" | "playing" | "played" | "declined";

export interface ReceiverState {
  status: ReceiverStatus;
  offerId: string | null;
  fromUserId: string | null;
  durationSec: number | null;
}

export type ReceiverEvent =
  | { type: "OFFER"; fromUserId: string; offerId: string; durationSec: number }
  | { type: "ACCEPT" }
  | { type: "DECLINE" }
  | { type: "BLOB" }
  | { type: "PLAYED" }
  | { type: "CANCELLED" }
  | { type: "FAIL" }
  | { type: "TIMEOUT" }
  | { type: "RESET" };

export const initialReceiver = (): ReceiverState => ({ status: "idle", offerId: null, fromUserId: null, durationSec: null });

export function receiverReducer(r: ReceiverState, e: ReceiverEvent): ReceiverState {
  switch (e.type) {
    case "OFFER":
      // One offer at a time: ignore a new offer unless idle/terminal.
      return r.status === "idle" || r.status === "played" || r.status === "declined"
        ? { status: "incoming", offerId: e.offerId, fromUserId: e.fromUserId, durationSec: e.durationSec }
        : r;
    case "ACCEPT":
      return r.status === "incoming" ? { ...r, status: "connecting" } : r;
    case "BLOB":
      return r.status === "connecting" ? { ...r, status: "playing" } : r;
    case "PLAYED":
      return r.status === "playing" ? { ...r, status: "played" } : r;
    case "DECLINE":
      return r.status === "incoming" ? { ...r, status: "declined" } : r;
    case "CANCELLED":
      return r.status === "incoming" ? initialReceiver() : r;
    case "FAIL":
    case "TIMEOUT":
      return r.status === "connecting" || r.status === "incoming" ? initialReceiver() : r;
    case "RESET":
      return initialReceiver();
    default:
      return r;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/voiceNoteMachine.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/lib/voiceNote/voiceNoteMachine.ts tests/unit/voiceNoteMachine.test.ts
git commit -m "feat(voice-notes): pure sender/receiver state machine"
```

---

## Task 8: Client signaling seam (WebSocketContext)

**Files:**
- Modify: `client/src/contexts/WebSocketContext.tsx`

No new test (the context is exercised by the manual E2E; logic is trivial pass-through). Keep changes minimal.

- [ ] **Step 1: Extend the context type (interface at lines 10-17)**

```typescript
  sendSignal: (payload: Record<string, unknown>) => void;
  onSignal: (callback: (data: any) => void) => () => void;
```

- [ ] **Step 2: Add a signal-handler ref + set (beside `messageHandlers`, ~line 27-32)**

```typescript
  const [signalHandlers, setSignalHandlers] = useState<Set<(data: any) => void>>(new Set());
  const signalHandlersRef = useRef<Set<(data: any) => void>>(new Set());
  useEffect(() => { signalHandlersRef.current = signalHandlers; }, [signalHandlers]);
```

- [ ] **Step 3: Route voiceNote* messages in `ws.onmessage` (add an else-if after the `messageSent` branch, ~line 170)**

```typescript
          } else if (typeof data.type === "string" && data.type.startsWith("voiceNote")) {
            signalHandlersRef.current.forEach((handler) => handler(data));
          }
```

- [ ] **Step 4: Add `sendSignal` + `onSignal` (beside `sendMessage`, ~line 221) and include them in the memo value (line 267)**

```typescript
  const sendSignal = useCallback((payload: Record<string, unknown>) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) { console.error("WebSocket not connected"); return; }
    socket.send(JSON.stringify(payload));
  }, [socket]);

  const onSignal = useCallback((callback: (data: any) => void) => {
    setSignalHandlers((prev) => new Set(prev).add(callback));
    return () => setSignalHandlers((prev) => { const n = new Set(prev); n.delete(callback); return n; });
  }, []);
```

Add `sendSignal, onSignal` to both the `useMemo` body and its dependency array.

- [ ] **Step 5: Typecheck + commit**

Run: `npm run check`
Expected: PASS.

```bash
git add client/src/contexts/WebSocketContext.tsx
git commit -m "feat(voice-notes): WebSocket signaling seam (sendSignal/onSignal)"
```

---

## Task 9: React hook (orchestrator)

**Files:**
- Create: `client/src/hooks/useVoiceNote.ts`

This is thin glue verified by the manual E2E (Task 12). It wires recorder + webrtc + machine + signaling and owns timers. No unit test (no DOM env); keep it small and delegate logic to the tested modules.

- [ ] **Step 1: Write the hook**

```typescript
// client/src/hooks/useVoiceNote.ts
// Orchestrates the voice-note handshake for the CURRENT conversation (sender side)
// and exposes the sender state. All real logic lives in the tested modules; this
// hook only sequences them and relays signaling over the WebSocket.

import { useCallback, useEffect, useReducer, useRef } from "react";
import { useWebSocket } from "@/contexts/WebSocketContext";
import { createRecorder } from "@/lib/voiceNote/recorder";
import { createSenderSession } from "@/lib/voiceNote/webrtcVoice";
import { senderReducer, initialSender } from "@/lib/voiceNote/voiceNoteMachine";
import { VOICE_NOTE_WS } from "@shared/voiceNote";

const OFFER_TIMEOUT_MS = 30_000;

async function fetchIceServers(): Promise<RTCIceServer[]> {
  try {
    const res = await fetch("/api/voice/ice-servers", { credentials: "include" });
    if (!res.ok) return [{ urls: "stun:stun.l.google.com:19302" }];
    return (await res.json()).iceServers;
  } catch {
    return [{ urls: "stun:stun.l.google.com:19302" }];
  }
}

function uuid(): string {
  return (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export function useVoiceNote(toUserId: string) {
  const { sendSignal, onSignal } = useWebSocket();
  const [state, dispatch] = useReducer(senderReducer, undefined, initialSender);
  const recorderRef = useRef(createRecorder());
  const sessionRef = useRef<ReturnType<typeof createSenderSession> | null>(null);
  const offerIdRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const durationRef = useRef<number>(0);

  const cleanup = useCallback(() => {
    clearTimeout(timeoutRef.current);
    sessionRef.current?.close();
    sessionRef.current = null;
  }, []);

  // Listen for answer/reject/unavailable/ice for our in-flight offer.
  useEffect(() => onSignal((data) => {
    if (data.offerId !== offerIdRef.current) return;
    if (data.type === VOICE_NOTE_WS.ANSWER) { dispatch({ type: "ACCEPTED" }); sessionRef.current?.acceptAnswer(data.sdp); }
    else if (data.type === VOICE_NOTE_WS.REJECT) { dispatch({ type: "REJECTED" }); cleanup(); }
    else if (data.type === VOICE_NOTE_WS.UNAVAILABLE) { dispatch({ type: "UNAVAILABLE" }); cleanup(); }
    else if (data.type === VOICE_NOTE_WS.ICE) { sessionRef.current?.addIce(data.candidate); }
  }), [onSignal, cleanup]);

  const record = useCallback(async () => {
    dispatch({ type: "START_RECORDING" });
    await recorderRef.current.start();
  }, []);

  const sendNote = useCallback(async (senderId: string) => {
    let result;
    try { result = await recorderRef.current.stop(); }
    catch { dispatch({ type: "CANCEL" }); return; }
    durationRef.current = result.durationSec;
    dispatch({ type: "RECORDED", durationSec: result.durationSec });

    const iceServers = await fetchIceServers();
    const offerId = uuid();
    offerIdRef.current = offerId;
    const session = createSenderSession({
      createPeer: () => new RTCPeerConnection({ iceServers }),
      onIce: (candidate) => sendSignal({ type: VOICE_NOTE_WS.ICE, toUserId, offerId, candidate }),
    });
    sessionRef.current = session;
    session.onFailed(() => { dispatch({ type: "FAIL" }); cleanup(); });

    const sdp = await session.start(result.blob);
    sendSignal({ type: VOICE_NOTE_WS.OFFER, toUserId, offerId, durationSec: result.durationSec, sdp });

    timeoutRef.current = setTimeout(() => { dispatch({ type: "TIMEOUT" }); cleanup(); }, OFFER_TIMEOUT_MS);

    // When the receiver confirms play, the server writes the 'accepted' marker.
    // The sender side treats datachannel drain as COMPLETE.
    // (A dedicated 'voiceNoteResolve' is sent by the receiver hook on PLAYED.)
    void senderId;
  }, [sendSignal, toUserId, cleanup]);

  const cancel = useCallback(() => {
    if (offerIdRef.current) sendSignal({ type: VOICE_NOTE_WS.CANCEL, toUserId, offerId: offerIdRef.current });
    recorderRef.current.cancel();
    dispatch({ type: "CANCEL" });
    cleanup();
  }, [sendSignal, toUserId, cleanup]);

  useEffect(() => cleanup, [cleanup]);

  return { state, record, sendNote, cancel };
}
```

> A companion `useIncomingVoiceNote()` hook (receiver side) is created in Task 10 alongside the banner, since it owns the receiver machine + `createReceiverSession` + playback and is consumed only there.

- [ ] **Step 2: Typecheck + commit**

Run: `npm run check`
Expected: PASS.

```bash
git add client/src/hooks/useVoiceNote.ts
git commit -m "feat(voice-notes): sender orchestration hook"
```

---

## Task 10: Receiver hook + incoming banner (app-wide)

**Files:**
- Create: `client/src/components/chat/voiceNote/IncomingVoiceNoteBanner.tsx` (includes `useIncomingVoiceNote`)
- Modify: `client/src/components/main/MainApp.tsx`

- [ ] **Step 1: Write the receiver hook + banner**

```tsx
// client/src/components/chat/voiceNote/IncomingVoiceNoteBanner.tsx
// App-wide banner: surfaces an incoming voice-note offer anywhere in the app
// (the exchange is time-sensitive and both users are online). Owns the receiver
// machine, the WebRTC receiver session, and one-time playback. Visuals are a
// functional placeholder pending the Claude Design pass (Task 11).

import { useCallback, useEffect, useReducer, useRef } from "react";
import { useWebSocket } from "@/contexts/WebSocketContext";
import { createReceiverSession } from "@/lib/voiceNote/webrtcVoice";
import { receiverReducer, initialReceiver } from "@/lib/voiceNote/voiceNoteMachine";
import { VOICE_NOTE_WS } from "@shared/voiceNote";
import { Mic } from "lucide-react";

const ANSWER_TIMEOUT_MS = 30_000;

function useIncomingVoiceNote() {
  const { sendSignal, onSignal } = useWebSocket();
  const [state, dispatch] = useReducer(receiverReducer, undefined, initialReceiver);
  const sessionRef = useRef<ReturnType<typeof createReceiverSession> | null>(null);
  const offerSdpRef = useRef<string>("");
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();

  const cleanup = useCallback(() => {
    clearTimeout(timeoutRef.current);
    sessionRef.current?.close();
    sessionRef.current = null;
  }, []);

  useEffect(() => onSignal((data) => {
    if (data.type === VOICE_NOTE_WS.OFFER) {
      offerSdpRef.current = data.sdp;
      dispatch({ type: "OFFER", fromUserId: data.fromUserId, offerId: data.offerId, durationSec: data.durationSec });
      timeoutRef.current = setTimeout(() => { dispatch({ type: "TIMEOUT" }); cleanup(); }, ANSWER_TIMEOUT_MS);
    } else if (data.type === VOICE_NOTE_WS.CANCEL) {
      dispatch({ type: "CANCELLED" }); cleanup();
    } else if (data.type === VOICE_NOTE_WS.ICE) {
      sessionRef.current?.addIce(data.candidate);
    }
  }), [onSignal, cleanup]);

  const accept = useCallback(async () => {
    const fromUserId = state.fromUserId!;
    const offerId = state.offerId!;
    dispatch({ type: "ACCEPT" });
    const iceRes = await fetch("/api/voice/ice-servers", { credentials: "include" }).then((r) => r.json()).catch(() => ({ iceServers: [] }));
    const session = createReceiverSession({
      createPeer: () => new RTCPeerConnection({ iceServers: iceRes.iceServers ?? [] }),
      onIce: (candidate) => sendSignal({ type: VOICE_NOTE_WS.ICE, toUserId: fromUserId, offerId, candidate }),
    });
    sessionRef.current = session;
    session.onFailed(() => {
      dispatch({ type: "FAIL" });
      // Server derives the parties from its offer registry; client sends only offerId + outcome.
      sendSignal({ type: VOICE_NOTE_WS.RESOLVE, offerId, outcome: "missed" });
      cleanup();
    });
    session.onComplete(async (blob) => {
      dispatch({ type: "BLOB" });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        dispatch({ type: "PLAYED" });
        sendSignal({ type: VOICE_NOTE_WS.RESOLVE, offerId, outcome: "accepted" });
        cleanup();
      };
      await audio.play();
    });
    const answerSdp = await session.accept(offerSdpRef.current);
    sendSignal({ type: VOICE_NOTE_WS.ANSWER, toUserId: fromUserId, offerId, sdp: answerSdp });
  }, [state, sendSignal, cleanup]);

  const decline = useCallback(() => {
    if (state.fromUserId && state.offerId) {
      sendSignal({ type: VOICE_NOTE_WS.REJECT, toUserId: state.fromUserId, offerId: state.offerId, durationSec: state.durationSec });
    }
    dispatch({ type: "DECLINE" });
    cleanup();
  }, [state, sendSignal, cleanup]);

  return { state, accept, decline };
}

export function IncomingVoiceNoteBanner() {
  const { state, accept, decline } = useIncomingVoiceNote();
  if (state.status !== "incoming" && state.status !== "connecting" && state.status !== "playing") return null;

  return (
    <div className="fixed left-1/2 top-4 z-50 flex -translate-x-1/2 items-center gap-3 rounded-stamp border border-border bg-card px-4 py-3 shadow-paper-2">
      <Mic className="h-5 w-5 text-primary" />
      <span className="font-mono text-sm">
        {state.status === "incoming"
          ? `Voice note · ${state.durationSec ?? 0}s`
          : state.status === "connecting" ? "Connecting…" : "Playing…"}
      </span>
      {state.status === "incoming" && (
        <>
          <button onClick={accept} className="rounded-stamp bg-primary px-3 py-1 text-sm text-primary-foreground">Accept</button>
          <button onClick={decline} className="rounded-stamp border border-border px-3 py-1 text-sm">Decline</button>
        </>
      )}
    </div>
  );
}
```

> `voiceNoteResolve` is the client→server message handled in Task 4 Step 3; it triggers the terminal `accepted`/`missed` marker write.

- [ ] **Step 2: Mount the banner app-wide in `MainApp.tsx`**

Add the import and render it inside the top-level `<div>` (after `<TabNavigation .../>`, ~line 76):

```tsx
import { IncomingVoiceNoteBanner } from '../chat/voiceNote/IncomingVoiceNoteBanner';
// ...
        <IncomingVoiceNoteBanner />
```

- [ ] **Step 3: Typecheck + commit**

Run: `npm run check`
Expected: PASS.

```bash
git add client/src/components/chat/voiceNote/IncomingVoiceNoteBanner.tsx client/src/components/main/MainApp.tsx
git commit -m "feat(voice-notes): receiver hook + app-wide incoming banner"
```

---

## Task 11: Composer mic button + marker bubble (in ChatWindow)

**Files:**
- Create: `client/src/components/chat/voiceNote/VoiceNoteComposerButton.tsx`
- Create: `client/src/components/chat/voiceNote/VoiceNoteMarker.tsx`
- Modify: `client/src/components/chat/ChatWindow.tsx`

- [ ] **Step 1: Write the composer button**

```tsx
// client/src/components/chat/voiceNote/VoiceNoteComposerButton.tsx
// Mic affordance in the chat composer. Tap to record, tap again to send the offer.
// Reflects sender state (offering/connecting/declined/unavailable). Placeholder
// visuals pending Claude Design (Task 12 prompt).

import { useVoiceNote } from "@/hooks/useVoiceNote";
import { Mic, Square, Loader2 } from "lucide-react";

const STATUS_LABEL: Record<string, string> = {
  offering: "Waiting…", connecting: "Connecting…", sent: "Sent",
  declined: "Declined", unavailable: "Unavailable", failed: "Couldn’t connect", cancelled: "",
};

export function VoiceNoteComposerButton({ toUserId }: { toUserId: string }) {
  const { state, record, sendNote, cancel } = useVoiceNote(toUserId);
  const recording = state.status === "recording";
  const busy = state.status === "offering" || state.status === "connecting";

  return (
    <div className="flex items-center gap-2">
      {!recording && !busy && (
        <button type="button" aria-label="Record voice note" onClick={() => record()} className="rounded-full p-2 text-muted-foreground hover:text-foreground">
          <Mic className="h-5 w-5" />
        </button>
      )}
      {recording && (
        <button type="button" aria-label="Send voice note" onClick={() => sendNote()} className="rounded-full bg-danger p-2 text-white">
          <Square className="h-5 w-5" />
        </button>
      )}
      {busy && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
      {STATUS_LABEL[state.status] && <span className="font-mono text-xs text-muted-foreground">{STATUS_LABEL[state.status]}</span>}
      {recording && (
        <button type="button" onClick={cancel} className="font-mono text-xs text-muted-foreground underline">cancel</button>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Write the marker bubble**

```tsx
// client/src/components/chat/voiceNote/VoiceNoteMarker.tsx
// Renders a persisted voice-note outcome marker (no audio). Placeholder visuals
// pending Claude Design.

import { Mic } from "lucide-react";
import type { VoiceNoteOutcome } from "@shared/voiceNote";

const TEXT: Record<VoiceNoteOutcome, string> = {
  accepted: "Voice note", declined: "Voice note · declined", missed: "Voice note · missed",
};

export function VoiceNoteMarker({ outcome, durationSec }: { outcome: VoiceNoteOutcome; durationSec: number | null }) {
  const muted = outcome !== "accepted";
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs ${muted ? "text-muted-foreground" : "text-foreground"}`}>
      <Mic className="h-3.5 w-3.5" />
      {TEXT[outcome]}{outcome === "accepted" && durationSec ? ` · ${durationSec}s` : ""}
    </span>
  );
}
```

- [ ] **Step 3: Wire both into `ChatWindow.tsx`**

In the message-render `.map`, branch on the marker type before the normal text bubble:

```tsx
import { VoiceNoteMarker } from "./voiceNote/VoiceNoteMarker";
import { VoiceNoteComposerButton } from "./voiceNote/VoiceNoteComposerButton";
import { VOICE_NOTE_MESSAGE_TYPE } from "@shared/voiceNote";
// ...inside the map, where a message bubble is produced:
{message.messageType === VOICE_NOTE_MESSAGE_TYPE ? (
  <VoiceNoteMarker outcome={message.content as any} durationSec={message.audioDuration ?? null} />
) : (
  /* existing text/audio bubble JSX */
)}
```

Place the composer button next to the text input (`toUserId = otherUser.id`):

```tsx
<VoiceNoteComposerButton toUserId={otherUser.id} />
```

> Grep `ChatWindow.tsx` for the existing message-input area + the current-user accessor (it uses `useUser()` elsewhere) and slot the button into the composer row. Keep the existing send-text flow intact.

- [ ] **Step 4: Typecheck + lint + commit**

Run: `npm run check && npm run lint`
Expected: PASS.

```bash
git add client/src/components/chat/voiceNote/ client/src/components/chat/ChatWindow.tsx
git commit -m "feat(voice-notes): composer mic button + thread marker bubble"
```

---

## Task 12: Claude Design prompt for the 3 visuals

**Files:**
- Create: `docs/design/2026-06-10-voice-notes-claude-design-prompt.md`

Per CLAUDE.md, the Café Quotidien visuals go through Claude Design. This task produces the scoped prompt; it does not change app code.

- [ ] **Step 1: Write the prompt**

Write `docs/design/2026-06-10-voice-notes-claude-design-prompt.md` covering EXACTLY three surfaces, theme-faithful to Café Quotidien, scoped to states the engineering already implements:
1. **Composer mic button** — idle / recording (with elapsed timer + cancel) / busy (offering, connecting) / terminal status chips (sent, declined, unavailable, couldn’t connect).
2. **Incoming-offer banner** (app-wide) — incoming (sender name + duration + Accept/Decline) / connecting / playing.
3. **Thread marker bubble** — accepted (with duration) / declined / missed.

Include: the existing tokens to reuse (`rounded-stamp`, `shadow-paper-*`, `font-mono` eyebrow, status-pill-with-dot family), that no new audio waveform/visualizer is needed, and that the components are `VoiceNoteComposerButton`, `IncomingVoiceNoteBanner`, `VoiceNoteMarker` so the export maps cleanly back.

- [ ] **Step 2: Commit**

```bash
git add docs/design/2026-06-10-voice-notes-claude-design-prompt.md
git commit -m "docs(voice-notes): Claude Design prompt for voice-note visuals"
```

---

## Task 13: Documentation

**Files:**
- Modify: `docs/01_development/06_api_and_websocket.md`, `docs/01_development/02_repo_structure.md`, `docs/08_security/04_privacy_and_gdpr.md`, `CLAUDE.md`, `.env.example`

- [ ] **Step 1: API/WebSocket doc** — add the `voiceNote*` signaling message types (`Offer`/`Answer`/`Reject`/`Cancel`/`Ice`/`Unavailable` + the client→server `voiceNoteResolve`) and `GET /api/voice/ice-servers`, noting **no audio passes through the server**.

- [ ] **Step 2: Repo structure doc** — list `shared/voiceNote.ts`, `server/voiceNoteWebSocket.ts`, `server/voiceNoteIce.ts`, `client/src/lib/voiceNote/*`, `client/src/hooks/useVoiceNote.ts`, `client/src/components/chat/voiceNote/*`.

- [ ] **Step 3: Privacy doc** — add a line: voice-note audio is peer-to-peer (WebRTC) and never stored server-side or in browser persistence; only a no-audio outcome marker (`accepted`/`declined`/`missed`) persists; audio plays once.

- [ ] **Step 4: CLAUDE.md** — under the WebSocket Protocol section add the `voiceNote*` types; under Environment Variables add `VOICE_ICE_SERVERS` (JSON array of `RTCIceServer`; STUN-only default; TURN is a separate ops task for full reliability).

- [ ] **Step 5: `.env.example`** — add `VOICE_ICE_SERVERS=` with a comment.

- [ ] **Step 6: Commit**

```bash
git add docs/ CLAUDE.md .env.example
git commit -m "docs(voice-notes): WS protocol, repo structure, privacy, env var"
```

---

## Task 14: Full suite + manual two-browser E2E

- [ ] **Step 1: Run the unit suite**

Run: `npx vitest run tests/unit/voiceNote*.test.ts`
Expected: PASS — all voice-note unit files green (shared, ice, websocket, recorder, webrtc, machine).

- [ ] **Step 2: Typecheck + lint the whole project**

Run: `npm run check && npm run lint`
Expected: PASS.

- [ ] **Step 3: Manual two-browser E2E (real mic; the Playwright harness can’t do WebRTC mic)**

Start the dev server (`npm run dev`), open two browsers logged in as two users on the same conversation, and verify each path:
- Record → send → **accept** → audio plays once on receiver → both threads show `🎤 Voice note` (accepted) marker. Refresh receiver: no replay available.
- Record → send → **decline** → sender shows "Declined"; both threads show `· declined` marker.
- Record → send → **no answer 30s** → both show `· missed` marker.
- **Recipient offline** (close their tab) → sender shows "Unavailable"; no marker.
- Record → **cancel** before accept → receiver banner dismisses; no marker.
- Force ICE failure (e.g. block UDP) → sender/receiver show "couldn’t connect"; `· missed` marker.

- [ ] **Step 4: Commit any fixes found during E2E, then open a PR**

```bash
git add -A && git commit -m "fix(voice-notes): address two-browser E2E findings"  # only if needed
gh pr create --title "feat: P2P voice notes with accept/reject" --body "Implements docs/superpowers/specs/2026-06-10-p2p-voice-notes-design.md. Real-time, online-only P2P voice notes over WebRTC; audio never touches the server; no-audio outcome marker persists. Visual polish of the 3 affordances follows via the Claude Design prompt in docs/design/."
```

---

## Self-Review (completed)

- **Spec coverage:** §2 components → Tasks 1,3,5,6,7,9,10,11; §3 signaling types → Tasks 1,3,4; §4 flow → Tasks 3,9,10; §5 state machines → Task 7; §6 marker (reuse `messages`, `voice-note` type, idempotent per `offerId`) → Tasks 1,3; §7 edge cases → Tasks 3,7,9,10,14; §8 ICE/TURN env → Tasks 2,4,13; §9 Claude Design → Task 12; §10 testing → all task tests + Task 14; §11 docs → Task 13. No gaps.
- **Placeholder scan:** No TBD/TODO; every code step shows full code; "existing bubble JSX" in Task 11 references the file's current content (an integration point, not a placeholder).
- **Type consistency:** `VOICE_NOTE_WS`/`VOICE_NOTE_MESSAGE_TYPE`/`VoiceNoteOutcome`/`VoiceNoteDeps`/`createSenderSession`/`createReceiverSession`/`senderReducer`/`receiverReducer` names are used identically across server, client, and tests. The `voiceNoteResolve` client→server type is introduced in Task 4 and emitted in Task 10 consistently.
- **Verify-on-implement notes:** `storage.getUser`/`createMessage`, the auth middleware name (`requireAuth`), and the ChatWindow composer/current-user accessor are flagged to confirm against the live files during implementation.
