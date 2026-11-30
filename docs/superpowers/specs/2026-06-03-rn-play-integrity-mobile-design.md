# RN Play Integrity Mobile Module — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-03
**Builds on:** Phase 2b (server verifies a raw classic Play Integrity token via `decodeIntegrityToken`, expecting `nonce == base64url(SHA-256("userId:duelId"))`) — shipped (PR #28).
**Spec parents:** `docs/superpowers/specs/2026-06-03-pro-tier-phase2b-play-integrity-design.md`

## Context

The Phase-2b server gates Android Bean earning on a real Play Integrity token sent as `x-attestation-token` + `x-attestation-platform: android` on `POST /api/duels/:id/answer`. The React Native app (`/mobile`) currently sends no such token, so production Android earning never fires. This module makes the app **acquire a raw classic Play Integrity token on-device** and attach it — completing the end-to-end Android earning path.

### Decisions locked during brainstorming
- **Custom Android native module** (Kotlin, `IntegrityManager`) producing the **raw classic token** — matches the merged server (`decodeIntegrityToken`) with **zero server change**. Not Firebase App Check (different token format) and not a community lib (maintenance/new-arch risk).
- **Nonce computed in native** as `base64url(SHA-256("<userId>:<duelId>"))` — one derivation, byte-identical to the server.
- **Per-duel token cache with a ~4-min TTL** (under the server's 5-min freshness), to cover async answers without sending a stale token.
- **`getAttestationToken` returns `null`, never throws** — any failure (non-Android, no Play Services, offline, error) omits the header → earn 0, duel still plays (fail-closed, consistent with the server).
- **iOS out of scope** (Phase 2c). **No UI** (background capability; no Claude Design prompt).

### Out of scope
- iOS App Attest (Phase 2c).
- Any server change (the server already verifies the raw token, unchanged).
- New UI/screens.
- On-device / Play Console validation automation (manual, see Testability).

## Goal

On a genuine Android device, submitting a duel answer also sends a fresh, `(userId,duelId)`-bound Play Integrity token; on any failure or non-Android, the answer is sent without a token and the duel is unaffected.

## Architecture

Three units with clear seams:

### Unit 1 — Android native module (Kotlin)
`mobile/android/app/src/main/java/com/coffeeshopmobile/playintegrity/` — `PlayIntegrityModule` + `PlayIntegrityPackage` (registered in the app's package list).
- Exposes `requestIntegrityToken(userId: String, duelId: String, promise: Promise)`.
- Computes the nonce **in native**:
  ```kotlin
  val raw = MessageDigest.getInstance("SHA-256").digest("$userId:$duelId".toByteArray(Charsets.UTF_8))
  val nonce = Base64.encodeToString(raw, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
  ```
  (Must equal Node's `createHash("sha256").update(`${userId}:${duelId}`).digest("base64url")` — verified by a fixed known-vector in the JS tests + a server cross-check.)
- Calls the classic API:
  ```kotlin
  val mgr = IntegrityManagerFactory.create(reactContext)
  mgr.requestIntegrityToken(
    IntegrityTokenRequest.builder().setNonce(nonce).setCloudProjectNumber(CLOUD_PROJECT_NUMBER).build()
  ).addOnSuccessListener { promise.resolve(it.token()) }
   .addOnFailureListener { promise.reject("PLAY_INTEGRITY_ERROR", it) }
  ```
- Gradle: add `com.google.android.play:integrity:<current>` to `mobile/android/app/build.gradle`. `CLOUD_PROJECT_NUMBER` comes from a build config field / `gradle.properties` (the Google Cloud project number linked to the app).
- The module does no caching and no header logic — it only mints a token. (Single responsibility.)

### Unit 2 — JS wrapper + cache (`mobile/src/services/attestation.ts`)
```ts
export async function getAttestationToken(userId: string, duelId: string): Promise<string | null>
```
- `Platform.OS !== 'android'` → `null` (no native call).
- In-memory cache keyed by `duelId`: `{ token, acquiredAt }`. If a cached token is < `TTL_MS` (240_000) old → return it. Else call `NativeModules.PlayIntegrity.requestIntegrityToken(userId, duelId)`, cache, return.
- Wrap the native call in try/catch; on ANY rejection/throw/missing-module → return `null` (and `console.warn` once). **Never throws.**
- A small `clearAttestationCache(duelId?)` for tests / explicit invalidation.

### Unit 3 — Wiring (`apiClient.ts` + `duelApi.ts`)
- `apiClient` request/`post`/`get` gain an optional `extraHeaders?: Record<string,string>` merged into the built headers (after the standard Content-Type/Cookie/CSRF, before the fetch). Backward-compatible (optional).
- `duelApi.answer(id, questionId, selectedAnswer, userId)` (add `userId`, supplied by the caller — the duel screen has it from UserContext):
  ```ts
  const token = await getAttestationToken(userId, id);
  const extraHeaders = token ? { 'x-attestation-token': token, 'x-attestation-platform': 'android' } : undefined;
  return apiClient.post(`/api/duels/${id}/answer`, { questionId, selectedAnswer }, extraHeaders);
  ```
- The duel answer screen passes the current user id into `duelApi.answer`.

## Data flow
Answer submit (Android, genuine device) → `getAttestationToken(userId, duelId)` → cache miss → native mints a token bound to `nonce=base64url(SHA256(userId:duelId))` → JS attaches `x-attestation-*` headers → server recomputes the same nonce, verifies via Google, sets `earnAttested` → finalize credits (Phase 2a/2b). Non-Android or any failure → no headers → no earn, duel proceeds.

## Error handling & degradation
- Native reject / module absent / non-Android / offline → `getAttestationToken` returns `null` → headers omitted → earn 0, **duel never blocked**.
- A stale cached token is never sent (TTL < server freshness). A clock-skew or just-expired token simply fails server verification → earn 0 (no crash).
- No PII or token is logged (only a generic warn on failure).

## Testing
**JS-level (vitest/jest, here):**
- `getAttestationToken`: returns the native token on success; returns `null` when the native module rejects, is absent, or `Platform.OS !== 'android'`; serves a cached token within the TTL and re-acquires after it expires (`clearAttestationCache` / fake timers).
- `apiClient`: `extraHeaders` are merged into the outgoing request; absent when not provided (no regression to existing calls).
- `duelApi.answer`: attaches the two attestation headers when `getAttestationToken` resolves a token; sends none when it resolves `null`.
- A fixed known-vector test asserting the JS-expected nonce for a sample `(userId,duelId)` matches `base64url(sha256(...))` — the same value the Kotlin module must produce (documents the cross-language contract).

**NOT testable here (manual, document as a release checklist):** the Kotlin module, the Gradle/Play Services build, and that Google accepts the produced token end-to-end — requires an Android device/emulator with Play Services, the app in Play Console, the Cloud project linked, and the server configured with `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME`. Verify a real duel answer on a device flips `earnAttested` and credits Beans.

## Documentation impact (on implementation)
- `mobile/` README / `CLAUDE.md` — the native module, `getAttestationToken`, the `CLOUD_PROJECT_NUMBER` build config, and the manual on-device verification checklist.
- `docs/00_overview/04_roadmap.md` — Android earning end-to-end complete (server + mobile); Phase 2c (iOS) remains.
- `docs/01_development/06_api_and_websocket.md` — note the mobile client now sends the Play Integrity headers on Android duel answers.
