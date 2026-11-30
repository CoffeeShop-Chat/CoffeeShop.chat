# Pro Tier — Phase 2c: iOS App Attest (Server) — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-04
**Builds on:** Phase 2b (Android Play Integrity server: `PlayIntegrityVerifier` behind the `AttestationVerifier` seam, nonce `base64url(SHA-256("userId:duelId"))`, `x-attestation-token` / `x-attestation-platform` on `POST /api/duels/:id/answer`) — shipped (PR #28).
**Spec parents:** `docs/superpowers/specs/2026-06-03-pro-tier-phase2b-play-integrity-design.md`

## Context

Bean earning on duel-answer is attestation-gated. Phase 2b made genuine **Android** instances pass the gate; **iOS earns 0** because `PlayIntegrityVerifier.verify` returns `false` for `platform !== 'android'`. Phase 2c adds the iOS counterpart — **Apple App Attest** — behind the same `AttestationVerifier` seam, so duel earning stays platform-agnostic and the economy code is untouched.

Unlike Play Integrity (one self-contained token), App Attest is a **two-step, stateful** protocol:
1. **Register (once per device key):** the app mints a Secure-Enclave key and `attestKey`s it against a server-issued one-time challenge; the server verifies the attestation against Apple's App Attest CA and stores the key's **public key + signCount**.
2. **Per duel answer (assertion):** the app signs `clientDataHash = SHA-256(nonce)` with that key; the server verifies the signature with the stored public key.

### Decisions locked during brainstorming
- **Scope: server-complete, RN deferred.** This phase ships the challenge + registration endpoints, the key store, and the `AppAttestVerifier` behind the seam. The **React Native iOS native module** (Swift `DCAppAttestService` wrapper + JS bridge + `duelApi` wiring) is a separate later sub-project — exactly how the RN Play Integrity module followed the 2b server. iOS earning only *fires* once that module lands.
- **Crypto via a vetted library behind an injectable seam.** The CBOR decode / X.509 chain-to-Apple's-root / signature mechanics come from a focused, well-tested App Attest library (don't hand-roll crypto — secure-by-default). It's wrapped behind injectable `verifyAttestation` / `verifyAssertion` functions, mirroring Phase 2b's injectable `decode`. The **policy** (app-id match, nonce match, counter, user-binding) is ours and unit-tested with fakes.
- **Counter: track + reject only on rollback.** Store `signCount` per key; accept assertions where `new >= stored` (advance to the new value), reject only a strictly-decreasing count (a cloned/rolled-back key). Detects key extraction while allowing idempotent retries; doesn't fight the idempotent-earning model.
- **Fail closed everywhere**, identical to Android: any failure → `verify()` returns `false` → earn 0, the duel still plays.

### Replay / threat model (inherited from 2b)
The per-answer assertion is bound to one `(user, duel)` via the deterministic nonce, and earning is idempotent (set-once `earnAttested` + per-duel ledger unique key + race-safe completion). Replaying a valid assertion only ever re-marks the same `(user, duel)` — harmless. The signCount rollback check adds cloned-key detection on top. As in 2b: if a future change makes `earnAttested` gate anything **non-idempotent or per-answer**, a single-use assertion store would be needed — the assertion itself is not one-shot.

### Out of scope
- The RN iOS native module + on-device Swift/Xcode work (separate sub-project).
- Live verification against Apple (needs a real device + Apple Developer account + a published app); the library glue is thin and not unit-tested against live Apple, mirroring `makeGooglePlayIntegrityDecode`.
- iOS earning actually firing end-to-end (pending the RN module).

## Goal

A genuine iOS app instance registers its App Attest key once, then attaches a valid assertion on each duel answer; the server verifies it against the stored key and the `(user, duel)` nonce and flips `earnAttested` — so iOS earns Beans on the same terms as Android. Every failure path credits nothing and never blocks the duel.

## Architecture

The existing `AttestationVerifier.verify(token, platform, userId, nonce)` interface and the duel-answer call site (`server/duelRoutes.ts`) are **unchanged**. A new composite verifier routes by platform.

```
duel answer ──> getAttestationVerifier().verify(token, platform, userId, nonce)
                         │
                 CompositeAttestationVerifier
                   ├── platform 'android' ─> PlayIntegrityVerifier   (Phase 2b)
                   └── platform 'ios'     ─> AppAttestVerifier        (Phase 2c)
```

iOS `x-attestation-token` is `base64( JSON({ keyId, assertion }) )` — the verifier parses it to get both the key identifier and the assertion blob. (`assertion` is the base64 CBOR assertion from `DCAppAttestService.generateAssertion`.)

### Unit 1 — Key store (`shared/schema.ts` + `server/storage.ts`)
New table `app_attest_keys`:
```ts
export const appAttestKeys = pgTable("app_attest_keys", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyId: varchar("key_id", { length: 256 }).notNull(),               // Apple App Attest key identifier (base64)
  publicKey: text("public_key").notNull(),                            // attested public key (base64 DER / PEM)
  signCount: integer("sign_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
}, (t) => [
  unique("app_attest_keys_key_id_uq").on(t.keyId),                    // a key identifier is globally unique (device-bound)
  index("app_attest_keys_user_idx").on(t.userId),
]);
```
Storage methods:
- `createAppAttestKey({ userId, keyId, publicKey, signCount })` — used by registration; on conflict on `keyId` **owned by the same user**, update `publicKey`/`signCount` (re-attest after reinstall); a `keyId` owned by a **different** user is rejected (checked in the route before insert).
- `getAppAttestKey(keyId)` → `{ id, userId, keyId, publicKey, signCount } | undefined`.
- `advanceAppAttestSignCount(keyId, newCount)` → **race-safe** guarded update:
  `UPDATE app_attest_keys SET sign_count = $newCount, last_used_at = now() WHERE key_id = $keyId AND sign_count <= $newCount RETURNING id`.
  Returns `true` iff a row was updated (counter equal-or-forward); `false` on rollback (`new < stored`) or missing key.

### Unit 2 — Challenge store (`shared/schema.ts` + `server/storage.ts`)
App Attest **attestation** must bind to a server-issued one-time challenge. New table `app_attest_challenges`:
```ts
export const appAttestChallenges = pgTable("app_attest_challenges", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  challenge: varchar("challenge", { length: 128 }).notNull(),        // random base64url, 32 bytes
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  unique("app_attest_challenges_challenge_uq").on(t.challenge),
  index("app_attest_challenges_user_idx").on(t.userId),
]);
```
Storage methods:
- `createAppAttestChallenge({ challenge, userId, expiresAt })`.
- `consumeAppAttestChallenge(challenge, userId)` → **atomic single-use**:
  `DELETE FROM app_attest_challenges WHERE challenge = $challenge AND user_id = $userId AND expires_at > now() RETURNING id`.
  Returns `true` iff a live challenge for this user was found and consumed.

(Assertions need **no** challenge — `clientDataHash = SHA-256(nonce)` where `nonce` is the deterministic `base64url(SHA-256("userId:duelId"))`, mirroring the Play Integrity nonce.)

### Unit 3 — `AppAttestVerifier` (`server/appAttestVerifier.ts`, behind the seam)
```ts
export interface AppAttestKeyStore {
  get(keyId: string): Promise<{ userId: string; publicKey: string; signCount: number } | undefined>;
  advanceSignCount(keyId: string, newCount: number): Promise<boolean>; // false on rollback/missing
}

// Library-backed, injected. Throws on any invalid assertion; returns the new counter.
export type VerifyAssertion = (args: {
  assertion: string; publicKey: string; clientDataHash: Buffer; expectedAppId: string;
}) => Promise<{ signCount: number }>;

export class AppAttestVerifier implements AttestationVerifier {
  constructor(private opts: { appId: string; keyStore: AppAttestKeyStore; verifyAssertion: VerifyAssertion }) {}

  async verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean> {
    if (platform !== "ios") return false;
    let keyId: string, assertion: string;
    try {
      ({ keyId, assertion } = JSON.parse(Buffer.from(token, "base64").toString("utf8")));
      if (typeof keyId !== "string" || typeof assertion !== "string") return false;
    } catch { return false; }                                   // unparseable token → fail closed

    const key = await this.opts.keyStore.get(keyId);
    if (!key || key.userId !== userId) return false;            // unknown key, or borrowed from another user

    const clientDataHash = createHash("sha256").update(nonce).digest();
    let result: { signCount: number };
    try {
      result = await this.opts.verifyAssertion({
        assertion, publicKey: key.publicKey, clientDataHash, expectedAppId: this.opts.appId,
      });
    } catch (e) {
      console.warn("[attestation] App Attest assertion verify failed:", (e as Error).message);
      return false;                                              // bad signature / app-id / RP-ID → fail closed
    }
    return this.opts.keyStore.advanceSignCount(keyId, result.signCount); // false on rollback
  }
}
```
- `clientDataHash = SHA-256(nonce)` — the iOS client signs the same `(user, duel)`-bound value the Android nonce encodes.
- The library's `verifyAssertion` is responsible for: CBOR-decoding the assertion, verifying the signature over `clientDataHash` with `publicKey`, and checking the App ID / RP-ID hash. Our policy adds: platform gate, token parse, key existence + **user-binding**, and the counter rollback check.

### Unit 4 — Registration routes (`server/iosAttestationRoutes.ts`)
Registered via `registerIosAttestationRoutes(app, { authenticateSession, csrfProtection, apiLimiter })` from `server/routes.ts`, mirroring `registerBeanPurchaseRoutes`.

- **`POST /api/attestation/ios/challenge`** (`authenticateSession + csrfProtection + apiLimiter`): generate a 32-byte random base64url challenge; `createAppAttestChallenge({ challenge, userId, expiresAt: now + 5 min })`; return `{ challenge }`. `503` if App Attest is not configured (no `APP_ATTEST_APP_ID`).
- **`POST /api/attestation/ios/register`** (same middleware): body `{ keyId, attestation, challenge }`.
  1. `consumeAppAttestChallenge(challenge, userId)` — `400` if missing/expired/not-this-user.
  2. Reject if `getAppAttestKey(keyId)` exists with a **different** `userId` (`409` — a device key can't move users).
  3. Injectable `verifyAttestation({ attestation, keyId, challenge, expectedAppId, allowDevelopment })` (library-backed) → verifies the attestation cert chain to Apple's App Attest root, the nonce (= `SHA-256(challenge)` per Apple's format), the RP-ID/App-ID, and the keyId; throws on any failure; returns `{ publicKey, signCount }`. `400` on throw.
  4. `createAppAttestKey({ userId, keyId, publicKey, signCount })` (upsert for same-user re-attest).
  5. `200 { registered: true }`.

`verifyAttestation` / `verifyAssertion` are produced by a thin factory `makeAppleAppAttest(appId, { allowDevelopment })` in `server/appleAppAttest.ts` (wraps the chosen library) — the analog of `makeGooglePlayIntegrityDecode`. Not unit-tested against live Apple.

### Unit 5 — Wiring (`server/attestation.ts` + `server/index.ts`)
- New `CompositeAttestationVerifier implements AttestationVerifier` holding `{ android?: AttestationVerifier; ios?: AttestationVerifier }`; `verify()` dispatches by `platform` to the matching sub-verifier, returning `false` if that platform has no configured verifier (fail closed). Keeps the single global `verify(token, platform, …)` interface — `duelRoutes.ts` is untouched.
- `initAttestation()` builds each sub-verifier from its env and installs the composite:
  - Android: `PlayIntegrityVerifier` when `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` set (as today).
  - iOS: `AppAttestVerifier` when `APP_ATTEST_APP_ID` set, using `makeAppleAppAttest(APP_ATTEST_APP_ID, { allowDevelopment: APP_ATTEST_ALLOW_DEVELOPMENT === 'true' && NODE_ENV !== 'production' })` and a key-store adapter over the storage methods.
  - Neither configured → the fail-closed `StubAttestationVerifier` stays (earning off in prod).

## Config / secrets
- `APP_ATTEST_APP_ID` — `<TeamID>.<bundleId>` (e.g. `ABCDE12345.chat.coffeeshop.app`). Presence enables iOS attestation; absence → iOS earning stays off (fail-closed, the challenge/register endpoints return `503`).
- `APP_ATTEST_ALLOW_DEVELOPMENT` — `true` accepts development/TestFlight attestations (the `appattestdevelop` environment). Forced off when `NODE_ENV === 'production'`.

## Data flow
- **Register:** app mints key → `POST /challenge` → app `attestKey(keyId, SHA256(challenge))` → `POST /register { keyId, attestation, challenge }` → server verifies + stores `{ publicKey, signCount }`.
- **Earn:** duel answer → app `generateAssertion(keyId, SHA256(nonce))` → `x-attestation-token: base64(JSON{keyId, assertion})`, `x-attestation-platform: ios` → `AppAttestVerifier.verify` → `earnAttested` set → Phase-2a credit.
- Any failure or unregistered/non-iOS → no header or `verify → false` → earn 0, duel proceeds.

## Error handling & fraud
- **Unparseable token / unknown keyId / foreign-user keyId / bad signature / wrong App-ID / counter rollback** → `verify → false`, fail closed.
- **Forged/replayed attestation at registration** → one-time challenge consumed atomically; invalid attestation rejected by the library; a foreign-owned keyId is `409`.
- **Replayed assertion** → re-marks the same `(user, duel)`; harmless (idempotent earning), and a decreasing counter is rejected.
- **Library/glue error** → caught → `false` (earn off), never crashes the answer path.
- No secrets, tokens, or PII logged.

## Testing
**Unit (`AppAttestVerifier`, injected fakes — no live Apple):**
- valid assertion → `true` and the key store's counter advances;
- `platform !== 'ios'` → `false`; unparseable token → `false`; unknown keyId → `false`; key `userId` ≠ caller → `false`; `verifyAssertion` throws → `false`; counter rollback (`advanceSignCount → false`) → `false`.

**Unit (`CompositeAttestationVerifier`):** routes `android`→android verifier, `ios`→ios verifier; unconfigured platform → `false`.

**Integration (registration endpoints, supertest + injected fake `verifyAttestation`, against `geowhisper_test`):**
- `POST /challenge` issues + stores a challenge; `503` when unconfigured.
- `POST /register`: valid → stores the key (`200`); missing/expired/foreign-user challenge → `400`; `keyId` owned by another user → `409`; invalid attestation (fake throws) → `400`; same-user re-attest upserts.
- Challenge is single-use (second consume fails) and expires.

**Storage:** `advanceAppAttestSignCount` race-safe guard (equal/forward updates; rollback returns false); `consumeAppAttestChallenge` atomic single-use.

**Library glue (`makeAppleAppAttest`)** — thin, **not** unit-tested against live Apple (mirrors `makeGooglePlayIntegrityDecode`); a manual on-device checklist is the release gate.

**Schema:** `app_attest_keys` + `app_attest_challenges` are **new tables** — additive, so `db:push` applies them without the populated-table truncate prompt. `scripts/setup-test-db.sh` picks them up on a fresh push.

## Library selection
A focused, maintained App Attest verification library is chosen at implementation time (candidates: `node-app-attest`, `appattest-checker`, or equivalent with current Apple-root handling and TypeScript types). The exact package is an implementation detail behind `makeAppleAppAttest` / the injected `verifyAttestation`/`verifyAssertion` seam, so it's swappable without touching `AppAttestVerifier`, the routes, or the economy. If no library meets the bar, the fallback is `cbor` + `@peculiar/x509` + node `crypto` behind the same seam — but the default is a vetted library (don't hand-roll crypto).

## Documentation impact (on implementation)
- `.env.example` + `CLAUDE.md` — `APP_ATTEST_APP_ID`, `APP_ATTEST_ALLOW_DEVELOPMENT`; the two iOS attestation endpoints; the key store; that iOS earning is server-ready but pending the RN iOS module.
- `docs/01_development/06_api_and_websocket.md` — `POST /api/attestation/ios/challenge`, `POST /api/attestation/ios/register`, and the iOS branch of the `x-attestation-*` headers on duel answer.
- `docs/08_security/` — App Attest verification model (attestation chain, assertion signature, user-binding, counter rollback, fail-closed).
- `docs/00_overview/04_roadmap.md` — Phase 2c server done; RN iOS module + live device verification remain.
- `docs/01_development/02_repo_structure.md` — new files (`appAttestVerifier.ts`, `appleAppAttest.ts`, `iosAttestationRoutes.ts`).
