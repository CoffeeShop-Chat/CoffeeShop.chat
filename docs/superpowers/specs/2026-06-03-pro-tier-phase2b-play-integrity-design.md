# Pro Tier — Phase 2b: Android Play Integrity Attestation — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-03
**Builds on:** Phase 2a (Beans economy + the `AttestationVerifier` seam in `server/attestation.ts`, which currently fails closed in production) — shipped (PR #27).
**Spec parents:** `docs/superpowers/specs/2026-06-03-pro-tier-phase2a-beans-economy-design.md`

## Context

Phase 2a gates Bean earning on `AttestationVerifier.verify(...)` but ships only a `StubAttestationVerifier` that **fails closed in production** — so production earning is currently disabled. Phase 2b makes earning actually work on Android by swapping in a real **Google Play Integrity** verifier behind the existing seam, with **no changes to the economy** (ledger/earn/spend) from Phase 2a.

### Decisions locked during brainstorming
- **Android only.** Play Integrity (Android). iOS App Attest is **Phase 2c** (stateful, two-phase, ~3× the work, ~5% audience). iOS tokens → not attested → earn 0 until 2c (consistent with fail-closed).
- **Verdict bar:** accept iff `appRecognitionVerdict == PLAY_RECOGNIZED` AND `deviceRecognitionVerdict` includes `MEETS_DEVICE_INTEGRITY` (genuine, uncompromised, Play-installed). Blocks emulators / rooted / tampered builds while admitting normal budget phones.
- **Server-first.** This spec covers the **server verifier + interface + config/wiring**, plus the **documented client contract**. The React Native native-module that acquires the token on-device is a separate **mobile follow-on** (needs a real device + Play Console). The fail-closed seam means shipping the server alone breaks nothing (earning stays off until the verifier is configured AND the client sends tokens).
- **Stateless replay binding** (no challenge endpoint / nonce table): the token is bound to `(userId, duelId)` via the Play Integrity nonce; the server recomputes and checks it.
- **Classic** server-side verification via Google's `decodeIntegrityToken` (Google does the decode; we apply policy).

### Out of scope
- iOS App Attest (Phase 2c).
- The RN native-module implementation (mobile follow-on; this spec defines its contract).
- Any economy/earn/spend change (Phase 2a is unchanged except the `verify()` signature gains a `nonce` arg).
- A general single-use nonce store (not needed; see Replay binding).

## Goal

On Android, a Bean is earned only when the duel-answer request carried a Play Integrity token proving a genuine, uncompromised, Play-installed app instance, bound to that exact `(user, duel)`. Production earning turns on when `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` are configured. Everything fails closed.

## Architecture

### Replay/binding strategy (why no challenge store)
The Play Integrity token embeds a `nonce` chosen at request time. We set `nonce = base64url(SHA256("<userId>:<duelId>"))`. The server recomputes the same value from the authenticated `userId` and the route's `duelId` and requires a match. This is stateless and replay-safe **for this use case**:
- `earnAttested` is set once per `(duel, participant)` and earning is idempotent (ledger `UNIQUE(refType,refId,reason,userId)`), so re-presenting a captured token for the same `(user, duel)` grants no extra Beans.
- A token bound to `(U, X)` cannot be reused for another duel `Y` (nonce mismatch) or another user `V` (mismatch + `markParticipantAttested` keys on the authed user).
- Genuine-device play is still bounded by the 50/day cap.
A single-use nonce store can be added later if a future action needs strict one-shot semantics; it is unnecessary here (YAGNI).

### Interface change
`server/attestation.ts` — extend the seam with the expected nonce:
```ts
export interface AttestationVerifier {
  verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean>;
}
```
`StubAttestationVerifier.verify` gains the `nonce` param (ignores it; still fails closed in production). This is a pre-prod seam — only the stub and the new verifier consume it.

### Unit 1 — `PlayIntegrityVerifier` (`server/playIntegrityVerifier.ts`)
Implements `AttestationVerifier`. Constructed with `{ packageName, decode }` where `decode(token) => Promise<DecodedIntegrityPayload>` is injectable (the real impl calls Google; tests inject a fake — no live Google in tests).

`verify(token, platform, userId, nonce)`:
1. If `platform !== 'android'` → `false` (App Attest is 2c).
2. `payload = await decode(token)` — on any throw → `false` (fail closed; log once).
3. Accept iff ALL:
   - `payload.requestDetails.requestPackageName === this.packageName`
   - `payload.requestDetails.nonce === nonce` (the `(userId,duelId)` binding)
   - `Date.now() - Number(payload.timestampMillis) <= 5 * 60 * 1000` (fresh; also reject future-dated beyond small skew)
   - `payload.appIntegrity.appRecognitionVerdict === 'PLAY_RECOGNIZED'`
   - `payload.deviceIntegrity.deviceRecognitionVerdict?.includes('MEETS_DEVICE_INTEGRITY')`
   - else `false`.

The real `decode` (in a small factory) uses `google-auth-library` to mint a service-account access token and `POST https://playintegrity.googleapis.com/v1/{packageName}:decodeIntegrityToken` with `{ integrity_token: token }`, returning `tokenPayloadExternal`. The factory is thin and not unit-tested against live Google; the policy logic is what tests cover.

### Unit 2 — Config + wiring (`server/attestation.ts`)
- Env (documented in `.env.example` / CLAUDE.md): `PLAY_INTEGRITY_SA_JSON` (service-account JSON or a path), `ANDROID_PACKAGE_NAME`.
- At module load (or an init called from `server/index.ts`): if BOTH are set, build the real `decode` from the service account and `setAttestationVerifier(new PlayIntegrityVerifier({ packageName, decode }))`. Otherwise leave the `StubAttestationVerifier` (fail-closed-in-prod) in place and log that earning is disabled. This is the single switch that turns on production earning.

### Unit 3 — Route nonce binding (`server/duelRoutes.ts`)
In `POST /api/duels/:id/answer`, change the attestation block to compute and pass the nonce:
```ts
const attToken = req.header("x-attestation-token");
const attPlatform = req.header("x-attestation-platform") as AttestationPlatform | undefined;
if (attToken && attPlatform) {
  const nonce = base64url(sha256(`${user.id}:${req.params.id}`));
  if (await getAttestationVerifier().verify(attToken, attPlatform, user.id, nonce)) {
    await storage.markParticipantAttested(req.params.id, user.id);
  }
}
```
(Helper for `base64url(sha256(...))` via Node `crypto`.)

### Unit 4 — Client contract (documented; mobile follow-on)
Android RN app, on the first duel answer:
1. `nonce = base64url(sha256(`${userId}:${duelId}`))`.
2. Request a Play Integrity token with that nonce (native module → `IntegrityManager`).
3. Send `x-attestation-token: <token>`, `x-attestation-platform: android` on the answer request (added in `mobile/src/services/apiClient.ts` / `duelApi.ts`).
The native-module choice (a maintained RN Play Integrity library vs a thin custom bridge) and Play Console setup are specced in the mobile follow-on.

## Data flow
Answer submit (Android) → route computes `nonce=SHA256(userId:duelId)` → `verify(token,'android',userId,nonce)` → `PlayIntegrityVerifier` decodes via Google + applies policy → `markParticipantAttested(duelId,userId)` → at finalize that participant earns (capped, per Phase 2a). No new tables.

## Error handling & degradation
Best-effort: missing token, bad verdict, nonce mismatch, stale timestamp, wrong package, Google API error, or `ios` platform → not attested → that participant earns 0; **the duel is never blocked**. If the verifier is unconfigured in production, the stub keeps earning off entirely. Errors are logged (rate-limited) without PII.

## Testing
Unit (`tests/unit/playIntegrityVerifier.test.ts`) with an injected fake `decode`:
- Accept: PLAY_RECOGNIZED + MEETS_DEVICE_INTEGRITY + matching package + matching nonce + fresh timestamp → true.
- Reject each independently: device verdict only MEETS_BASIC / empty; appRecognitionVerdict UNRECOGNIZED_VERSION; wrong packageName; nonce mismatch; stale timestamp (> 5 min); `decode` throws (Google error); `platform === 'ios'`.
Integration (extend `tests/integration/beans.test.ts` or a new file): with `setAttestationVerifier(new PlayIntegrityVerifier({ packageName, decode: fakeDecode }))`, a duel answer carrying a token whose fake-decoded nonce equals `SHA256(userId:duelId)` sets `earnAttested` and the participant earns; a token bound to a different duel/user does not. Restore the stub after (avoid global leakage).
No live Google calls in any test.

## Documentation impact (on implementation)
- `.env.example` + `CLAUDE.md` — `PLAY_INTEGRITY_SA_JSON`, `ANDROID_PACKAGE_NAME`; that earning is enabled in prod only when configured; the `(userId,duelId)` nonce binding.
- `docs/08_security/` — the Play Integrity verdict policy, the stateless binding + why it's replay-safe, fail-closed posture.
- `docs/01_development/06_api_and_websocket.md` — the `x-attestation-*` headers now expect a real Play Integrity token (Android); nonce derivation.
- `docs/00_overview/04_roadmap.md` — Phase 2b done (server); mobile Play Integrity follow-on + Phase 2c (iOS App Attest) queued.
