# P2P Voice Notes (with accept/reject) — Design

**Date:** 2026-06-10
**Status:** Approved (design); pending implementation plan
**Surface:** Web app (`client/` + `server/`). Mobile out of scope for this round.

## 1. Summary

Add **peer-to-peer voice notes** to the web chat, gated by a receiver **accept/reject** consent handshake. The recorded audio streams **browser-to-browser over WebRTC and never touches the server** — the server only relays the connection handshake (signaling) over the existing WebSocket. The feature is **real-time and online-only**: both users must be connected at the same moment; if the recipient is offline, the note cannot be sent.

A lightweight **thread marker** (no audio) persists in the conversation so there is a readable record that a voice note happened and its outcome (`accepted` / `declined` / `missed`). The audio itself is **ephemeral and plays once** — the receiver cannot replay it after a page refresh (Snapchat-style), and it is never stored on the server or in either browser's persistent storage.

This matches the app's anonymous, "no record of the conversation content" ethos while still giving the chat continuity.

### Decisions locked during brainstorming
- **Transport model:** True P2P (WebRTC), real-time handshake. Online-only is acceptable; offline recipient = "unavailable."
- **Persistence:** Option 2 — thread marker persisted server-side **without** audio; audio plays once, no replay after refresh.
- **WebRTC implementation:** Raw `RTCPeerConnection` + `RTCDataChannel` (no third-party helper library).

## 2. Goals / Non-goals

**Goals**
- Record a voice note in the web composer and offer it to a chat peer.
- Receiver gets an explicit **Accept / Decline** prompt before any audio transfers.
- On accept, audio transfers P2P and auto-plays once on the receiver.
- A thread marker records the outcome for both parties, live (no refresh needed).
- Audio never persists on the server or in either browser.

**Non-goals (YAGNI)**
- No offline / store-and-forward voice delivery (online-only by design).
- No replay after refresh; no audio caching (Option 3 was explicitly declined).
- No live two-way voice "calls" — this is a one-shot recorded note over a data channel.
- No mobile (React Native) implementation this round.
- No transcription, waveforms-from-audio-analysis beyond a simple recording UI, or group voice notes.

## 3. Architecture & components

Each unit has one job and is testable in isolation.

### Client
- **`client/src/lib/voiceNote/recorder.ts`** — `MediaRecorder` wrapper. Start/stop capture; returns `{ blob, durationSec, mimeType }`. Enforces the 1–30s duration window. Surfaces mic-permission denial as a typed error. Knows nothing about WebRTC, React, or chat.
- **`client/src/lib/voiceNote/webrtcVoice.ts`** — `RTCPeerConnection` + `RTCDataChannel` wrapper. Given a signaling transport (send/receive of `offer`/`answer`/`ice`) and a recorded blob, it establishes the peer connection and transfers (sender) or receives + reassembles (receiver) the blob in chunks. API: `createSenderSession(blob)`, `createReceiverSession()`, each exposing `start()/accept()/reject()/cancel()` as relevant plus events `onIce`, `onProgress`, `onComplete(blob)`, `onFailed(reason)`. ICE server list is injected (not hard-coded). Knows nothing about React or chat.
- **`client/src/hooks/useVoiceNote.ts`** — orchestrator. Wires recorder + webrtcVoice to the WebSocket signaling messages and exposes the sender/receiver **state machine** (§5) to the UI. Owns the 30s no-answer timeout and the "one offer in flight at a time" rule.
- **UI affordances** (visual design via Claude Design — see §9):
  - Composer **mic button** (tap to start, tap to stop → offer) + a recording indicator with elapsed time and a cancel control.
  - **Incoming-offer banner** — app-wide (not only when that chat is open): `🎤 <username> — 0:08 · Accept · Decline`.
  - **Thread-marker bubble** — `🎤 Voice note · <outcome>` rendered in the message list.

### Server (`server/routes.ts`)
- New WebSocket signaling message types relayed peer-to-peer via the existing `sendToUser(userId, payload)` helper. **No audio bytes pass through the server** — only SDP and ICE candidates.
- On a terminal outcome (`accepted` / `declined` / `missed`), the server writes the **thread-marker message** to the `messages` table and pushes a `newMessage` to both participants (reusing the existing relay so the marker appears live and bumps the unread badge — the same path fixed in the MainApp app-wide listener).
- Reuses the existing auth (cookie/session WS), rate limiting, and the per-message validation seam.

## 4. Signaling + transfer flow

```
Sender records → { blob, durationSec }
  └─ WS → voiceNoteOffer { toUserId, durationSec, sdp }
        server: recipient online?  no → voiceNoteUnavailable back to sender (no marker)
                                   yes → relay offer to recipient
Receiver: incoming banner "🎤 <user> — 0:08 · Accept / Decline"
  ├─ Decline       → WS voiceNoteReject → sender: "declined";  server writes marker "declined"
  ├─ 30s no answer → sender + receiver time out;               server writes marker "missed"
  └─ Accept        → WS voiceNoteAnswer { sdp }
        ICE candidates exchanged via WS voiceNoteIce (both directions)
        RTCDataChannel opens → sender sends blob in chunks → receiver reassembles
        receiver auto-plays once → both get marker "accepted";  server writes marker "accepted"
        connection fails (NAT / no TURN / timeout) → both see "couldn't connect"; marker "missed"
```

### WebSocket message types (client ⇄ server, relayed peer-to-peer)
- `voiceNoteOffer` `{ toUserId, durationSec, sdp }` (sender → receiver)
- `voiceNoteAnswer` `{ toUserId, sdp }` (receiver → sender)
- `voiceNoteReject` `{ toUserId }` (receiver → sender)
- `voiceNoteCancel` `{ toUserId }` (sender → receiver, before accept)
- `voiceNoteIce` `{ toUserId, candidate }` (both directions)
- `voiceNoteUnavailable` `{ toUserId }` (server → sender, recipient offline/busy)

The server validates the sender is authenticated, that `toUserId` is a real user, and applies a rate limit (reuse existing WS message limiter). It does not inspect or store SDP/ICE.

## 5. State machines

**Sender:** `idle → recording → offering (awaiting accept) → connecting (P2P) → sent` with terminal branches `declined`, `unavailable`, `failed`, `cancelled`.

**Receiver:** `idle → incoming (prompt) → connecting → playing → played` with terminal branch `declined`.

Rules:
- Only **one offer in flight per conversation** at a time; a second concurrent offer to a busy receiver is rejected with `voiceNoteUnavailable` ("busy").
- The receiver banner surfaces **app-wide** because the exchange is time-sensitive and both are online.
- The 30s no-answer timeout is owned by `useVoiceNote` on both ends; the server independently writes the `missed` marker if it never sees an answer/reject (whichever path resolves first wins; marker write is idempotent per offer id).

## 6. Data model — the marker

Reuse the `messages` table (`shared/schema.ts`). No new columns:
- `messageType = 'voice-note'` (fits the existing `varchar(10)` column exactly — 10 chars).
- `content` = the outcome string: `'accepted' | 'declined' | 'missed'`.
- `audioDuration` = recorded length in seconds (for display); `audioData` stays `null`.
- `senderId` / `receiverId` as usual so the marker threads correctly for both users.

Each offer carries a client-generated `offerId` (uuid) used to make the server-side marker write **idempotent** (one marker per offer regardless of which terminal signal arrives first). The `offerId` is not stored as a column; the marker write is guarded in-memory for the offer's short lifetime, then by the natural "one marker per resolved offer" flow.

Rendering: a `🎤 Voice note · <outcome>` bubble. `accepted` reads as delivered; `declined` and `missed` are styled as muted/neutral.

## 7. Errors & edge cases
- **Mic permission denied** → recorder surfaces a typed error; composer shows "Microphone access needed," no offer sent.
- **Recipient offline at offer time** → `voiceNoteUnavailable` → sender sees "unavailable," no marker written.
- **No answer in 30s** → both ends time out → marker `missed`.
- **Sender cancels mid-offer** → `voiceNoteCancel` → receiver banner dismisses; no marker (treated as never-sent) — *open for review: could alternatively write `missed`; default is no marker on sender-cancel-before-accept.*
- **ICE / connection failure** (strict NAT without TURN, data channel never opens within timeout) → both see "couldn't connect," marker `missed`.
- **Duration out of range** (<1s or >30s) → recorder refuses; reuses the existing 1–30s rule.
- **Second offer while one is in flight** → `voiceNoteUnavailable` ("busy").

## 8. Infra — ICE servers
- WebRTC requires STUN (free) by default and benefits from a **TURN relay** for the ~10–20% of users behind symmetric NAT.
- ICE config is injected via env: `VOICE_ICE_SERVERS` (JSON array of `RTCIceServer`) with a public STUN default when unset. Without TURN, strict-NAT peers degrade gracefully to "couldn't connect" → `missed` (no crash, no hang).
- Provisioning/operating a TURN server is a **separate ops task** required for full real-world reliability; the feature is functional on STUN-only for same-NAT / permissive-NAT pairs (covers local testing and most cases).
- New env var documented in CLAUDE.md + `.env.example`: `VOICE_ICE_SERVERS`.

## 9. UI / design workflow
Per CLAUDE.md's engineering/design split, engineering builds the **behavior** (state machine, recorder, WebRTC, signaling, marker) and the **visual design** of the three affordances (composer mic button + recording indicator, incoming-offer banner, marker bubble) goes through **Claude Design** in the Café Quotidien system. Deliverable: a scoped Claude Design prompt covering exactly those three surfaces. Implementation wires the approved visuals to the state machine.

## 10. Testing
- **Unit:** recorder (mock `MediaRecorder`, including permission-denied and duration bounds); `webrtcVoice` chunking/reassembly (mock `RTCPeerConnection`/`RTCDataChannel`); the server marker-writing + idempotency path; `useVoiceNote` state-machine transitions for every branch (sent, declined, missed/timeout, unavailable, cancelled, failed).
- **Manual two-browser E2E** (real WebRTC mic is impractical in the Playwright harness): record → offer → accept → hear audio → `accepted` marker; plus decline → `declined`; no-answer → `missed`; recipient offline → `unavailable`; sender cancel; forced ICE failure → `missed`.

## 11. Documentation touchpoints (definition of done)
- `docs/01_development/06_api_and_websocket.md` — the new `voiceNote*` WS message types.
- `docs/01_development/02_repo_structure.md` — new files under `client/src/lib/voiceNote/`.
- `CLAUDE.md` + `.env.example` — `VOICE_ICE_SERVERS`; the WebSocket protocol summary.
- `docs/08_security/04_privacy_and_gdpr.md` — note that voice-note audio is P2P and never server-stored; only the outcome marker persists.

## 12. Open questions (non-blocking)
- Sender-cancel-before-accept: no marker (default) vs. `missed` marker. Default chosen; revisit if product wants a visible trace.
- Whether the incoming-offer banner should also ring/vibrate or stay silent-visual. Default: silent-visual; defer to Claude Design.
