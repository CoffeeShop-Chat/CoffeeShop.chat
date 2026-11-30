# RN iOS App Attest Mobile Module — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-04
**Builds on:** Phase 2c (server verifies an iOS App Attest assertion: `AppAttestVerifier` behind the `AttestationVerifier` seam, plus `POST /api/attestation/ios/challenge` + `/register`; assertion `clientDataHash = SHA-256(nonce)`, `nonce = base64url(SHA-256("userId:duelId"))`; token = `base64(JSON{keyId, assertion})` on `POST /api/duels/:id/answer`) — shipped (PR #34).
**Spec parents:** `docs/superpowers/specs/2026-06-03-rn-play-integrity-mobile-design.md` (the Android analog), `docs/superpowers/specs/2026-06-04-pro-tier-phase2c-ios-app-attest-design.md`

## Context

The Phase-2c server gates iOS Bean earning on a real App Attest assertion sent as `x-attestation-token` + `x-attestation-platform: ios` on `POST /api/duels/:id/answer`. The React Native app sends no iOS token today (`getAttestationToken` returns `null` for iOS), so production iOS earning never fires. This module makes the app **register a Secure-Enclave App Attest key once** and **attach a fresh assertion on each duel answer** — completing the end-to-end iOS earning path, mirroring how the RN Play Integrity module (PR #29) completed Android after the 2b server.

App Attest is **two-step and stateful**, unlike Play Integrity's single token:
1. **Register (once per device key):** generate a Secure-Enclave key → get a one-time server challenge → `attestKey` over `SHA-256(challenge)` → `POST /register` → server verifies the attestation against Apple's CA and stores the public key + counter. The app persists the `keyId`.
2. **Per duel answer (assertion):** `generateAssertion` over `SHA-256(nonce)` → send `base64(JSON{keyId, assertion})`.

### Decisions locked during brainstorming
- **Lazy registration on first earn attempt.** Registration runs inside `getAttestationToken` the first time iOS attests with no stored `keyId`; self-healing, zero new UI or app wiring, fully behind the attestation service — mirrors the fail-closed "just works" Android model. Cost: the first duel answer does ~2 extra network calls + Secure-Enclave ops (one-time; assertions are cached after).
- **keyId in AsyncStorage, per-userId** (`appattest_keyId:<userId>`). The keyId is an identifier, not a secret (the private key never leaves the Secure Enclave). AsyncStorage is cleared on uninstall, matching the SE key's lifecycle, so a fresh install cleanly re-registers. (Keychain would persist across reinstalls → a stale keyId whose SE key is gone, for no security benefit.)
- **All SHA-256 + wire-format assembly happen natively** (JS has no crypto/base64 dependency), exactly the boundary the Android module uses (nonce computed in Kotlin). The Swift module returns the ready wire token.
- **Fail closed everywhere**, identical to Android: any failure → `getAttestationToken` returns `null` → the `x-attestation-*` headers are omitted → earn 0, the duel still plays, never throws.

### Out of scope
- Server changes (done & merged in PR #34).
- Live `APP_ATTEST_APP_ID` provisioning + the App Attest entitlement environment value (release config).
- Android (unchanged).
- On-device / Apple-account verification (manual release gate — the Swift module + Xcode build can't be verified here).
- iOS earning actually *firing* end-to-end (pending the on-device gate).

## Goal

On a genuine iOS device, the app registers its App Attest key once and thereafter attaches a fresh `(userId, duelId)`-bound assertion to each duel answer; the server verifies it and flips `earnAttested`, so iOS earns Beans on the same terms as Android. On any failure or non-iOS/unsupported device, the answer is sent without a token and the duel is unaffected.

## Architecture

Three units, mirroring the Android module's native-mints / JS-orchestrates split. The single difference is the one-time stateful registration.

```
duel answer → duelApi.answer(id, q, a, userId)
                → getAttestationToken(userId, duelId)            [attestation.ts, platform-aware]
                    iOS: ensure registered (lazy) → assertion
                        → NativeModules.AppAttest                [Swift, wraps DCAppAttestService]
                → attaches x-attestation-token + x-attestation-platform: ios
```

### Unit 1 — Swift native module
`mobile/ios/CoffeeShopMobile/AppAttest.swift` + an Objective-C bridge (`AppAttest.m` with `RCT_EXTERN_MODULE` / `RCT_EXTERN_METHOD`), registered the way the app already registers native modules (autolinked via the bridge; analogous to `PlayIntegrityModule`/`PlayIntegrityPackage` on Android). Wraps `DCAppAttestService.shared`; all methods are `RCTPromiseResolveBlock`-based; **single responsibility** — no caching, no storage, no header logic. SHA-256 via CryptoKit.

- `isSupported(): Promise<boolean>` → `DCAppAttestService.shared.isSupported`.
- `generateKey(): Promise<string>` → `generateKey()` → resolves the `keyId`.
- `attest(keyId: string, challenge: string): Promise<string>` → `clientDataHash = SHA256(challenge.utf8)`; `attestKey(keyId, clientDataHash:)` → resolves `base64(attestationObject)`.
- `generateAssertionToken(keyId: string, userId: string, duelId: string): Promise<string>` → computes `nonce = base64url(SHA256("userId:duelId"))`, `clientDataHash = SHA256(nonce.utf8)`, `generateAssertion(keyId, clientDataHash:)` → assembles and resolves the ready wire token `base64(JSON{keyId, assertion: base64(assertion)})`.

Any failure → `reject(code, message, error)`; the JS layer maps a rejection to `null`. The **invalid/unknown-key** case (e.g. `DCError.invalidKey`) is rejected with a distinguishable code (e.g. `"INVALID_KEY"`) so JS can clear the stored keyId and re-register.

Build/config (release gate, not verifiable here): the App Attest entitlement `com.apple.developer.devicecheck.appattest-environment` (the entitlements file exists; the environment value — `development`/`production` — is a release-config decision matching the server's `APP_ATTEST_ALLOW_DEVELOPMENT`).

### Unit 2 — iOS attestation service (extend `mobile/src/services/attestation.ts`)
Extend the existing file (don't replace the Android path). Add:
- A tiny `iosAttestApi` using `apiClient`: `challenge(): Promise<{challenge:string}>` → `POST /api/attestation/ios/challenge`; `register(body): Promise<{registered:boolean}>` → `POST /api/attestation/ios/register`. (`apiClient` carries the session cookie + CSRF.)
- A native typing: `interface AppAttestNative { isSupported(): Promise<boolean>; generateKey(): Promise<string>; attest(keyId,challenge): Promise<string>; generateAssertionToken(keyId,userId,duelId): Promise<string> }` off `NativeModules.AppAttest`.
- **`getAttestationToken` becomes platform-aware and returns `{ token: string; platform: 'android' | 'ios' } | null`** (today it returns `string | null`). The Android branch returns `{ token, platform: 'android' }`. The iOS branch:
  1. `!native?.isSupported` or `await isSupported()` false → `null` (cache the support result so it's checked once).
  2. **Lazy register** (guarded by an in-flight promise per userId so concurrent first-answers don't double-register): read `appattest_keyId:<userId>`; if absent → `keyId = generateKey()`; `challenge = (await iosAttestApi.challenge()).challenge`; `attestation = attest(keyId, challenge)`; `await iosAttestApi.register({keyId, attestation, challenge})`; on success `AsyncStorage.setItem('appattest_keyId:<userId>', keyId)`. Any failure → `null` (keyId NOT stored).
  3. **Assertion**, cached per `duelId` under the existing 4-min TTL (one native call per duel within the window, re-acquired after): `token = generateAssertionToken(keyId, userId, duelId)` → return `{ token, platform: 'ios' }`.
  - **Self-heal:** if `generateAssertionToken` rejects with the invalid-key code, `AsyncStorage.removeItem('appattest_keyId:<userId>')` and return `null` (next attempt re-registers). Other rejections → `null`, keyId kept.
- `clearAttestationCache(duelId?)` stays (also used by tests). The assertion TTL cache can remain the existing `Map` keyed by duelId.

### Unit 3 — wiring `duelApi.answer` (`mobile/src/services/duelApi.ts`)
Replace the hardcoded platform:
```ts
const att = userId ? await getAttestationToken(userId, id) : null;
const extraHeaders = att
  ? { 'x-attestation-token': att.token, 'x-attestation-platform': att.platform }
  : undefined;
```
Backward-compatible: Android still sends `platform: 'android'`; iOS now sends `'ios'`; `null` → no headers (unchanged behavior).

## Data flow
- **Register (once):** first iOS earn with no stored keyId → `generateKey` → `POST /challenge` → `attest(keyId, challenge)` (signs `SHA256(challenge)`) → `POST /register {keyId, attestation, challenge}` → server verifies cert chain to Apple + stores public key + counter → app stores `keyId`.
- **Earn (per answer):** `generateAssertionToken(keyId, userId, duelId)` (signs `SHA256(nonce)`, `nonce = base64url(SHA256("userId:duelId"))`) → `x-attestation-token = base64(JSON{keyId, assertion})`, `x-attestation-platform: ios` → server `AppAttestVerifier` verifies against the stored key + nonce + counter → `earnAttested` → Phase-2a credit.
- Non-iOS / unsupported / any failure → no headers → earn 0, duel proceeds.

## Error handling & degradation
- Non-iOS, `!isSupported`, register failure, assertion failure, native reject, offline → `getAttestationToken` returns `null`; the duel answer is sent without attestation headers; **never throws**.
- Invalid/unknown-key native error → stored keyId cleared → lazy re-register on the next attempt.
- A stale cached assertion is never sent (TTL 4 min < server 5-min freshness); a just-expired token simply fails server verification → earn 0 (no crash).
- No PII, keyId, or token logged (only a generic warn on failure, as the Android path does).

## Testing
**JS-level (jest, the existing mobile test setup) — mock `NativeModules.AppAttest`, `apiClient`/`iosAttestApi`, and `@react-native-async-storage/async-storage`:**
- `getAttestationToken` (iOS, `Platform.OS='ios'`): returns `null` when `isSupported` is false or the module is absent; on first call with no stored keyId, runs the register flow (generateKey → challenge → attest → register) exactly once and returns `{token, platform:'ios'}`; a second call reuses the stored keyId (no second register) and serves the assertion; assertion is cached per duel within the TTL (one `generateAssertionToken` call) and re-acquired after `clearAttestationCache`/expiry; a native reject or a failed `register` POST → `null` and never throws and does NOT store the keyId; an invalid-key reject clears the stored keyId so the next call re-registers.
- `getAttestationToken` (Android, `Platform.OS='android'`): still returns `{token, platform:'android'}` (no regression).
- `duelApi.answer`: attaches `x-attestation-token` + `x-attestation-platform` from the service's `{token, platform}` (asserts `ios` and `android` variants); sends no attestation headers when the service returns `null`.
- **Fixed known-vector test**: `base64url(SHA256("u1:d1"))` equals the agreed value (`1Cu14ZShpzbB_n4Kr3Be7gIbZik6HO8Tg4zGu6oOL6s`) — the cross-language nonce contract the Swift module (and the server) must match. (This vector already lives in the Android module's tests; keep it as the shared contract.)

**NOT testable here (manual on-device release checklist, documented in `mobile/README.md`):** the Swift module, the Xcode build + App Attest entitlement/environment, and that Apple + the server accept a real attestation + assertion end-to-end — requires a real iOS device, an Apple Developer account, the real `APP_ATTEST_APP_ID`, and the server configured with `APP_ATTEST_APP_ID`. Verify a real duel answer on a device registers a key and flips `earnAttested` + credits Beans.

## Documentation impact (on implementation)
- `mobile/README.md` / `CLAUDE.md` — the `AppAttest` Swift module, the lazy-register + assertion flow in `getAttestationToken`, the AsyncStorage keyId, and the manual on-device verification checklist (alongside the Play Integrity one).
- `docs/00_overview/04_roadmap.md` — iOS earning end-to-end complete (server + mobile), pending only on-device verification; the App Attest entitlement/env as a release gate.
- `docs/01_development/06_api_and_websocket.md` — note the mobile client now sends the App Attest headers on iOS duel answers (and registers via the challenge/register endpoints).
- CLAUDE.md Mobile section — the `AppAttest.swift`/`AppAttest.m` native module + the platform-aware `getAttestationToken` return shape.
