# Pro Tier — Phase 2b: Android Play Integrity Attestation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gate Android Bean earning on a real Google Play Integrity verdict — swapped in behind the Phase-2a `AttestationVerifier` seam — with zero economy changes and fail-closed defaults.

**Architecture:** Extend `verify()` with an expected `nonce` bound to `(userId, duelId)`. A `PlayIntegrityVerifier` (injectable `decode`) applies the verdict policy; a thin Google factory provides the real `decode` (mocked in tests). `initAttestation()` wires the real verifier in only when `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` are set; otherwise the fail-closed stub stays.

**Tech Stack:** TypeScript, Express, `google-auth-library` (new), Node `crypto`, Vitest + supertest (`geowhisper_test` DB).

**Spec:** `docs/superpowers/specs/2026-06-03-pro-tier-phase2b-play-integrity-design.md`
**Branch:** `feature/pro-tier-phase2b-play-integrity` (exists, spec committed).
**Out of scope:** iOS App Attest (Phase 2c), the RN native module (mobile follow-on), any earn/spend change.

---

## File Structure
- **Modify** `server/attestation.ts` — add `nonce` to the `AttestationVerifier` interface + `StubAttestationVerifier`; export `attestationNonce(userId, duelId)`; add `initAttestation()` (config-gated wiring).
- **Create** `server/playIntegrityVerifier.ts` — `PlayIntegrityVerifier` (policy, injectable `decode`) + `DecodedIntegrityPayload` type + `makeGooglePlayIntegrityDecode(...)` factory.
- **Modify** `server/duelRoutes.ts` — compute + pass the nonce in the answer route.
- **Modify** `server/index.ts` — call `initAttestation()` at startup.
- **Modify** `tests/unit/attestation.test.ts` — pass the new `nonce` arg.
- **Create** `tests/unit/playIntegrityVerifier.test.ts`.
- **Modify** `tests/integration/beans.test.ts` — a route-level attested-earn test with a fake decode.
- **Modify** `package.json` (+ `google-auth-library`), `.env.example`, `CLAUDE.md`, docs.

---

## Task 1: Extend the seam with the nonce binding

**Files:** Modify `server/attestation.ts`, `server/duelRoutes.ts`, `tests/unit/attestation.test.ts`.

- [ ] **Step 1: Update the failing stub tests to the new signature**

In `tests/unit/attestation.test.ts`, every `v.verify(token, platform, userId)` call gains a 4th `nonce` arg (the stub ignores it). Replace the existing test bodies with:
```ts
import { describe, it, expect } from "vitest";
import { StubAttestationVerifier, attestationNonce } from "../../server/attestation";

describe("StubAttestationVerifier", () => {
  const v = new StubAttestationVerifier();
  it("accepts a non-empty token with a valid platform (non-prod)", async () => {
    expect(await v.verify("tok", "android", "u1", "n")).toBe(true);
    expect(await v.verify("tok", "ios", "u1", "n")).toBe(true);
  });
  it("rejects an empty token or invalid platform", async () => {
    expect(await v.verify("", "android", "u1", "n")).toBe(false);
    expect(await v.verify("tok", "web" as any, "u1", "n")).toBe(false);
  });
  it("FAILS CLOSED in production", async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(await v.verify("tok", "android", "u1", "n")).toBe(false);
    } finally { process.env.NODE_ENV = prev; }
  });
});

describe("attestationNonce", () => {
  it("is a stable base64url SHA-256 of userId:duelId", () => {
    const a = attestationNonce("u1", "d1");
    expect(a).toBe(attestationNonce("u1", "d1"));
    expect(a).not.toBe(attestationNonce("u1", "d2"));
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, no padding/+/
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/attestation.test.ts`
Expected: FAIL — `attestationNonce` not exported / arity.

- [ ] **Step 3: Update `server/attestation.ts`**

Add the import and change the interface + stub + add the nonce helper:
```ts
import { createHash } from "crypto";
```
Interface:
```ts
export interface AttestationVerifier {
  verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean>;
}
```
Stub signature (add `_nonce`, behavior unchanged):
```ts
export class StubAttestationVerifier implements AttestationVerifier {
  async verify(token: string, platform: AttestationPlatform, _userId: string, _nonce: string): Promise<boolean> {
    if (process.env.NODE_ENV === "production") return false;
    return typeof token === "string" && token.length > 0 && (platform === "android" || platform === "ios");
  }
}
```
Add the exported nonce helper (used by the route, the verifier policy, and the client contract):
```ts
/** The Play Integrity nonce binding an attestation token to one (user, duel).
 *  base64url(SHA-256("<userId>:<duelId>")), no padding. */
export function attestationNonce(userId: string, duelId: string): string {
  return createHash("sha256").update(`${userId}:${duelId}`).digest("base64url");
}
```

- [ ] **Step 4: Update the answer-route call site**

In `server/duelRoutes.ts`, add `attestationNonce` to the attestation import, and change the block (lines ~118-123) to compute + pass the nonce:
```ts
      // Record attestation for earning (mobile app sends a device-attestation token
      // bound to this user+duel via the Play Integrity nonce).
      const attToken = req.header("x-attestation-token");
      const attPlatform = req.header("x-attestation-platform") as AttestationPlatform | undefined;
      if (attToken && attPlatform) {
        const nonce = attestationNonce(user.id, req.params.id);
        if (await getAttestationVerifier().verify(attToken, attPlatform, user.id, nonce)) {
          await storage.markParticipantAttested(req.params.id, user.id);
        }
      }
```
(Import line becomes: `import { getAttestationVerifier, attestationNonce, type AttestationPlatform } from "./attestation";`)

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/unit/attestation.test.ts` (PASS) and `npm run check` (0 errors) and `npm test -- tests/integration/beans.test.ts` (PASS — the 2a earning tests call `storage.markParticipantAttested` directly, so they're unaffected).

- [ ] **Step 6: Commit**

```bash
git add server/attestation.ts server/duelRoutes.ts tests/unit/attestation.test.ts
git commit -m "feat(attest): nonce-bound verify() + (userId,duelId) attestation nonce"
```

---

## Task 2: PlayIntegrityVerifier policy (injectable decode)

**Files:** Create `server/playIntegrityVerifier.ts`; Create `tests/unit/playIntegrityVerifier.test.ts`.

- [ ] **Step 1: Write the failing tests**

Create `tests/unit/playIntegrityVerifier.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { PlayIntegrityVerifier, type DecodedIntegrityPayload } from "../../server/playIntegrityVerifier";

const PKG = "chat.coffeeshop.app";
const NONCE = "the-expected-nonce";

function goodPayload(): DecodedIntegrityPayload {
  return {
    requestDetails: { requestPackageName: PKG, nonce: NONCE, timestampMillis: String(Date.now()) },
    appIntegrity: { appRecognitionVerdict: "PLAY_RECOGNIZED" },
    deviceIntegrity: { deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY", "MEETS_BASIC_INTEGRITY"] },
  };
}
const verifierWith = (p: DecodedIntegrityPayload | (() => Promise<DecodedIntegrityPayload>)) =>
  new PlayIntegrityVerifier({ packageName: PKG, decode: typeof p === "function" ? p : async () => p });

describe("PlayIntegrityVerifier", () => {
  it("accepts a genuine, recognized, correctly-bound, fresh token", async () => {
    expect(await verifierWith(goodPayload()).verify("tok", "android", "u1", NONCE)).toBe(true);
  });
  it("rejects iOS (App Attest is Phase 2c)", async () => {
    expect(await verifierWith(goodPayload()).verify("tok", "ios", "u1", NONCE)).toBe(false);
  });
  it("rejects a nonce mismatch (replay/rebinding)", async () => {
    expect(await verifierWith(goodPayload()).verify("tok", "android", "u1", "other-nonce")).toBe(false);
  });
  it("rejects a wrong package name", async () => {
    const p = goodPayload(); p.requestDetails.requestPackageName = "com.evil.app";
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects when the app is not Play-recognized", async () => {
    const p = goodPayload(); p.appIntegrity.appRecognitionVerdict = "UNRECOGNIZED_VERSION";
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects when device integrity is not met (emulator/rooted)", async () => {
    const p = goodPayload(); p.deviceIntegrity.deviceRecognitionVerdict = ["MEETS_BASIC_INTEGRITY"];
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
    const p2 = goodPayload(); p2.deviceIntegrity.deviceRecognitionVerdict = [];
    expect(await verifierWith(p2).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects a stale token (> 5 min)", async () => {
    const p = goodPayload(); p.requestDetails.timestampMillis = String(Date.now() - 6 * 60 * 1000);
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("fails closed when decode throws (Google error / malformed)", async () => {
    const v = verifierWith(async () => { throw new Error("google down"); });
    expect(await v.verify("tok", "android", "u1", NONCE)).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/playIntegrityVerifier.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/playIntegrityVerifier.ts` (policy + type only this task)**

```ts
import type { AttestationVerifier, AttestationPlatform } from "./attestation";

/** The fields of Google's decoded Play Integrity payload (`tokenPayloadExternal`)
 *  that we evaluate. Optional/loose because Google may omit fields for invalid tokens. */
export interface DecodedIntegrityPayload {
  requestDetails?: { requestPackageName?: string; nonce?: string; timestampMillis?: string };
  appIntegrity?: { appRecognitionVerdict?: string };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
}

export type IntegrityDecode = (token: string) => Promise<DecodedIntegrityPayload>;

const FRESH_MS = 5 * 60 * 1000;

/** Real Android attestation: decode the token (via Google, injected) and accept
 *  only a genuine, Play-recognized, device-integrity-meeting app instance whose
 *  token is bound to the expected (userId,duelId) nonce and is fresh. Fail closed. */
export class PlayIntegrityVerifier implements AttestationVerifier {
  constructor(private readonly opts: { packageName: string; decode: IntegrityDecode }) {}

  async verify(token: string, platform: AttestationPlatform, _userId: string, nonce: string): Promise<boolean> {
    if (platform !== "android") return false; // iOS App Attest is Phase 2c
    let p: DecodedIntegrityPayload;
    try {
      p = await this.opts.decode(token);
    } catch (e) {
      console.warn("[attestation] Play Integrity decode failed:", (e as Error).message);
      return false; // fail closed
    }
    const rd = p.requestDetails, ai = p.appIntegrity, di = p.deviceIntegrity;
    if (!rd || rd.requestPackageName !== this.opts.packageName) return false;
    if (rd.nonce !== nonce) return false;
    const ts = Number(rd.timestampMillis);
    if (!Number.isFinite(ts) || Date.now() - ts > FRESH_MS || ts - Date.now() > FRESH_MS) return false;
    if (ai?.appRecognitionVerdict !== "PLAY_RECOGNIZED") return false;
    if (!di?.deviceRecognitionVerdict?.includes("MEETS_DEVICE_INTEGRITY")) return false;
    return true;
  }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/unit/playIntegrityVerifier.test.ts` (8 pass) and `npm run check` (0).

- [ ] **Step 5: Commit**

```bash
git add server/playIntegrityVerifier.ts tests/unit/playIntegrityVerifier.test.ts
git commit -m "feat(attest): PlayIntegrityVerifier policy (injectable decode, fail-closed)"
```

---

## Task 3: Real Google decode factory

**Files:** Modify `package.json` (+ dep); Modify `server/playIntegrityVerifier.ts` (add the factory).

- [ ] **Step 1: Add the dependency**

Run: `npm install google-auth-library`
Expected: adds `google-auth-library` to `dependencies`; `package-lock.json` updated.

- [ ] **Step 2: Add the factory to `server/playIntegrityVerifier.ts`**

Append:
```ts
import { GoogleAuth } from "google-auth-library";

/** Builds the real `decode` that calls Google's Play Integrity API to decode a
 *  token server-side. Thin glue — not unit-tested against live Google; the policy
 *  in PlayIntegrityVerifier is what tests cover. */
export function makeGooglePlayIntegrityDecode(serviceAccountJson: string, packageName: string): IntegrityDecode {
  const credentials = JSON.parse(serviceAccountJson);
  const auth = new GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/playintegrity"] });
  const url = `https://playintegrity.googleapis.com/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken`;
  return async (token: string): Promise<DecodedIntegrityPayload> => {
    const client = await auth.getClient();
    const res = await client.request<{ tokenPayloadExternal?: DecodedIntegrityPayload }>({
      url, method: "POST", data: { integrity_token: token },
    });
    return res.data?.tokenPayloadExternal ?? {};
  };
}
```

- [ ] **Step 3: Verify it type-checks**

Run: `npm run check`
Expected: 0 errors. (No live test — the factory is exercised only in production; the policy is tested with an injected fake in Task 2.)

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json server/playIntegrityVerifier.ts
git commit -m "feat(attest): real Google Play Integrity decode factory (google-auth-library)"
```

---

## Task 4: Config + production wiring

**Files:** Modify `server/attestation.ts` (`initAttestation`); Modify `server/index.ts` (call it).

- [ ] **Step 1: Write the failing test**

Append to `tests/unit/attestation.test.ts`:
```ts
import { initAttestation, getAttestationVerifier, setAttestationVerifier, StubAttestationVerifier as Stub } from "../../server/attestation";
import { PlayIntegrityVerifier } from "../../server/playIntegrityVerifier";

describe("initAttestation wiring", () => {
  it("keeps the fail-closed stub when config is absent", () => {
    setAttestationVerifier(new Stub());
    const prevSa = process.env.PLAY_INTEGRITY_SA_JSON, prevPkg = process.env.ANDROID_PACKAGE_NAME;
    delete process.env.PLAY_INTEGRITY_SA_JSON; delete process.env.ANDROID_PACKAGE_NAME;
    try {
      initAttestation();
      expect(getAttestationVerifier()).toBeInstanceOf(Stub);
    } finally {
      if (prevSa) process.env.PLAY_INTEGRITY_SA_JSON = prevSa;
      if (prevPkg) process.env.ANDROID_PACKAGE_NAME = prevPkg;
      setAttestationVerifier(new Stub());
    }
  });
  it("wires the PlayIntegrityVerifier when both env vars are set", () => {
    const prevSa = process.env.PLAY_INTEGRITY_SA_JSON, prevPkg = process.env.ANDROID_PACKAGE_NAME;
    // A syntactically valid (fake) service account so GoogleAuth construction doesn't throw.
    process.env.PLAY_INTEGRITY_SA_JSON = JSON.stringify({ type: "service_account", client_email: "x@y.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\\nMII\\n-----END PRIVATE KEY-----\\n", project_id: "p" });
    process.env.ANDROID_PACKAGE_NAME = "chat.coffeeshop.app";
    try {
      initAttestation();
      expect(getAttestationVerifier()).toBeInstanceOf(PlayIntegrityVerifier);
    } finally {
      if (prevSa) process.env.PLAY_INTEGRITY_SA_JSON = prevSa; else delete process.env.PLAY_INTEGRITY_SA_JSON;
      if (prevPkg) process.env.ANDROID_PACKAGE_NAME = prevPkg; else delete process.env.ANDROID_PACKAGE_NAME;
      setAttestationVerifier(new Stub());
    }
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/attestation.test.ts`
Expected: FAIL — `initAttestation` not exported.

- [ ] **Step 3: Add `initAttestation` to `server/attestation.ts`**

```ts
import { PlayIntegrityVerifier, makeGooglePlayIntegrityDecode } from "./playIntegrityVerifier";

/** Wire the real Android verifier when configured; otherwise leave the
 *  fail-closed stub (earning stays off in prod). Call once at startup. */
export function initAttestation(): void {
  const sa = process.env.PLAY_INTEGRITY_SA_JSON;
  const pkg = process.env.ANDROID_PACKAGE_NAME;
  if (sa && pkg) {
    try {
      setAttestationVerifier(new PlayIntegrityVerifier({ packageName: pkg, decode: makeGooglePlayIntegrityDecode(sa, pkg) }));
      console.log("[attestation] Play Integrity verifier active for", pkg);
      return;
    } catch (e) {
      console.error("[attestation] failed to init Play Integrity verifier; staying fail-closed:", (e as Error).message);
    }
  } else if (process.env.NODE_ENV === "production") {
    console.warn("[attestation] PLAY_INTEGRITY_SA_JSON / ANDROID_PACKAGE_NAME not set — Bean earning DISABLED.");
  }
}
```
(Importing `playIntegrityVerifier` at the top of `attestation.ts` is fine — it imports only types from `attestation`, no cycle at runtime since the import is type-only there.)

- [ ] **Step 4: Call it at startup**

In `server/index.ts`, after `createApp()` (line ~18) and before `server.listen`, add:
```ts
  const { initAttestation } = await import("./attestation");
  initAttestation();
```
(Or a top-level `import { initAttestation } from "./attestation"` + a call in the startup sequence — match the file's existing import style.)

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/unit/attestation.test.ts` (all pass) and `npm run check` (0).

- [ ] **Step 6: Commit**

```bash
git add server/attestation.ts server/index.ts tests/unit/attestation.test.ts
git commit -m "feat(attest): initAttestation wires PlayIntegrityVerifier when configured"
```

---

## Task 5: Integration — route → real verifier (fake decode) → earn

**Files:** Modify `tests/integration/beans.test.ts`.

- [ ] **Step 1: Write the failing test**

Append to `tests/integration/beans.test.ts` (it has `seedUser`, `csrf`, `playableDuel`/`answerN` helpers, `getBalance`, and `storage`):
```ts
import { setAttestationVerifier, StubAttestationVerifier, attestationNonce } from "../../server/attestation";
import { PlayIntegrityVerifier } from "../../server/playIntegrityVerifier";
import { finalizeDuelIfReady } from "../../server/duelEngine";

describe("Play Integrity attested earning (route → verifier)", () => {
  afterEach(() => setAttestationVerifier(new StubAttestationVerifier())); // restore global

  function verifierBoundTo(expectedNonce: string) {
    // Fake decode returns a genuine payload whose nonce == the expected binding.
    return new PlayIntegrityVerifier({
      packageName: "chat.coffeeshop.app",
      decode: async () => ({
        requestDetails: { requestPackageName: "chat.coffeeshop.app", nonce: expectedNonce, timestampMillis: String(Date.now()) },
        appIntegrity: { appRecognitionVerdict: "PLAY_RECOGNIZED" },
        deviceIntegrity: { deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY"] },
      }),
    });
  }

  it("a correctly-bound Play Integrity token marks earnAttested via the answer route", async () => {
    const a = await seedUser("pi_a"); const b = await seedUser("pi_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    setAttestationVerifier(verifierBoundTo(attestationNonce(a.user.id, duel.id)));
    // a answers one question WITH a valid attestation header
    const reveal = await request(app).post(`/api/duels/${duel.id}/answer`)
      .set("Cookie", `sessionToken=${a.sessionToken}`).set("x-csrf-token", await csrf(a.sessionToken))
      .set("x-attestation-token", "any").set("x-attestation-platform", "android")
      .send({ questionId: duel.questionIds[0], selectedAnswer: "x" });
    expect([200, 400, 409]).toContain(reveal.status); // submit may validate the answer; attestation runs first regardless
    const [p] = (await db.select().from((await import("@shared/schema")).duelParticipants).where(eq((await import("@shared/schema")).duelParticipants.duelId, duel.id))).filter(r => r.userId === a.user.id);
    expect(p.earnAttested).toBe(true);
  });

  it("a token whose decoded nonce does NOT match (userId,duelId) is rejected", async () => {
    const a = await seedUser("pi_bad_a"); const b = await seedUser("pi_bad_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    setAttestationVerifier(verifierBoundTo("WRONG_NONCE")); // bound to the wrong value
    await request(app).post(`/api/duels/${duel.id}/answer`)
      .set("Cookie", `sessionToken=${a.sessionToken}`).set("x-csrf-token", await csrf(a.sessionToken))
      .set("x-attestation-token", "any").set("x-attestation-platform", "android")
      .send({ questionId: duel.questionIds[0], selectedAnswer: "x" });
    const [p] = (await db.select().from((await import("@shared/schema")).duelParticipants).where(eq((await import("@shared/schema")).duelParticipants.duelId, duel.id))).filter(r => r.userId === a.user.id);
    expect(p.earnAttested).toBe(false);
  });
});
```
Note: if `playableDuel` uses real seeded `questionIds` (it does, from Phase 2a), `duel.questionIds[0]` is a valid question. The first assertion accepts a range of submit statuses because the point is that the **attestation block runs before submitAnswer** and sets the flag regardless of the answer's correctness/validity.

- [ ] **Step 2: Run to verify the behavior**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: the new tests assert `earnAttested` true for the bound token, false for the mismatched one. If they fail, inspect why the route's `attestationNonce(user.id, duelId)` doesn't match the fake decode's nonce.

- [ ] **Step 3: Commit**

```bash
git add tests/integration/beans.test.ts
git commit -m "test(attest): route→PlayIntegrityVerifier sets earnAttested only for a bound token"
```

---

## Task 6: Docs + full suite

**Files:** Modify `.env.example`, `CLAUDE.md`, `docs/…`.

- [ ] **Step 1: Full verification**

Run: `npm run check` (0), `npm run lint` (0 errors), `npm test` (all pass). If anything fails, STOP and report.

- [ ] **Step 2: Update docs**

- `.env.example` — add (commented): `PLAY_INTEGRITY_SA_JSON` (service-account JSON for the Play Integrity API; enables Android Bean earning when set with the package name) and `ANDROID_PACKAGE_NAME`.
- `CLAUDE.md` — note: `server/playIntegrityVerifier.ts` (Android attestation; injectable `decode`), `initAttestation()` wiring (real verifier only when `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` set; else fail-closed stub), the `(userId,duelId)` nonce binding, and that iOS App Attest is Phase 2c.
- `docs/08_security/` (privacy/abuse doc) — Play Integrity verdict policy (`PLAY_RECOGNIZED` + `MEETS_DEVICE_INTEGRITY`), the stateless `(userId,duelId)` nonce and why it's replay-safe, fail-closed posture.
- `docs/01_development/06_api_and_websocket.md` — `POST /api/duels/:id/answer` `x-attestation-token` now expects a real Play Integrity token (Android) with `nonce = base64url(SHA-256("<userId>:<duelId>"))`; iOS not yet attested.
- `docs/00_overview/04_roadmap.md` — Phase 2b done (Android server); RN Play Integrity native-module follow-on + Phase 2c (iOS App Attest) queued.

- [ ] **Step 3: Commit**

```bash
git add .env.example CLAUDE.md docs
git commit -m "docs(attest): Phase 2b Play Integrity env, security, api + roadmap"
```

---

## Self-Review (completed)
- **Spec coverage:** interface+nonce binding → Task 1; verifier policy → Task 2; real Google decode → Task 3; config/wiring → Task 4; route→verifier integration → Task 5; docs → Task 6. ✓
- **Type consistency:** `verify(token, platform, userId, nonce)`, `attestationNonce(userId, duelId)`, `PlayIntegrityVerifier({packageName, decode})`, `DecodedIntegrityPayload`, `makeGooglePlayIntegrityDecode(sa, pkg)`, `initAttestation()` consistent across tasks. ✓
- **Fail-closed preserved:** stub stays in prod unless configured; verifier returns false on decode throw / bad verdict / nonce mismatch / iOS. ✓
- **Out of scope respected:** no iOS App Attest, no RN module, no economy change. ✓
- **Assumptions to verify during impl:** `client.request<...>` generic typing from `google-auth-library` (Task 3 — adjust the generic if tsc complains, the runtime call is correct); `server/index.ts` import style for `initAttestation` (Task 4).
