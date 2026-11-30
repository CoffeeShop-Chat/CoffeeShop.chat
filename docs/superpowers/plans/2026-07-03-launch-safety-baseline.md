# Launch Safety Baseline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the open-to-all-ages launch safety baseline — require an 18+ attestation at account creation, and disable voice notes across server + web + mobile — with no payment/SMS/vendor dependencies.

**Architecture:** The **server is authoritative**. A new nullable `age_attested_at` column is set at anonymous-account creation, and the creation endpoint returns `400` unless the request confirms `ageAttested === true`. A new `hasVoiceAccess()` entitlement (returns `false` in Phase 1) fail-closes **both** voice paths — the P2P `voiceNote*` signaling relay and the legacy store-and-forward audio-message path. Clients additionally hide the voice affordance behind a build-time flag and add a required 18+ checkbox at signup. This maps onto the existing tier/entitlement code; there is no new subsystem.

**Tech Stack:** TypeScript, Express, `ws` WebSocket, Drizzle ORM + PostgreSQL, Vitest + supertest (server tests), React + Vite (web), React Native + `react-native-paper` (mobile).

## Global Constraints

- **Voice fails closed.** `hasVoiceAccess()` returns `false` for everyone in Phase 1 — the only grantor (a completed fiat payment) does not exist yet. (spec §4a, §7.2)
- **Do NOT gate voice on `isPro()` / `hasProAccess()`.** Use the new `hasVoiceAccess()`. Bean-redeemed / admin-granted / free-window Pro must never unlock voice. (spec §7.2, D5)
- **18+ attestation is REQUIRED at anonymous account creation.** Creation returns `400` unless `ageAttested === true`. (spec D1)
- **Follow existing patterns:** Drizzle column style (`shared/schema.ts`), `VITE_*` env flags (`client/src/vite-env.d.ts`), mobile module-level `const` flags (`mobile/src/services/apiClient.ts`), `react-native-paper` `Checkbox.Item` (`mobile/.../TermsOfServiceScreen.tsx`).
- **No PII in production logs** (coords, username↔location). The attestation timestamp is server-authoritative; do not expose it in *other-user* payloads.
- **Test DB schema:** a nullable-column `db:push` is prompt-free. After a schema change run `bash scripts/setup-test-db.sh` to update the `geowhisper_test` DB before running tests that use the new column.
- **Commits:** every commit message ends with the trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>` (omitted from the step snippets below for brevity).
- **Reference spec:** `docs/superpowers/specs/2026-07-03-tiered-access-voice-monetization-design.md`.

---

### Task 1: 18+ attestation — schema + server enforcement

**Files:**
- Modify: `shared/schema.ts:37` (add column to the `users` table, after `beanBalance`)
- Modify: `server/routes.ts:1297` (destructure), `:1309-1362` (validation guard), `:1400-1410` (persist)
- Modify: `tests/integration/auth-session.test.ts:86-90` (existing `createAnonUser` helper)
- Create: `tests/integration/ageAttestation.test.ts`

**Interfaces:**
- Produces: `users.ageAttestedAt` (nullable `timestamp`); request field `ageAttested: boolean` on `POST /api/users/anonymous` (required `=== true`); response unchanged (`{ user, sessionToken }`).

- [ ] **Step 1: Add the `age_attested_at` column**

In `shared/schema.ts`, add the column immediately after the `beanBalance` line (currently `shared/schema.ts:37`), inside the `users` `pgTable`:

```ts
  beanBalance: integer("bean_balance").notNull().default(0), // cached balance in centibeans (1 Bean = 100); ledger is source of truth
  ageAttestedAt: timestamp("age_attested_at"),               // set at creation when the user confirms 18+; null on legacy/fixture rows
}, (table) => [
```

(`timestamp` is already imported at `shared/schema.ts:7`. Leaving `ageAttestedAt` OUT of `insertUserSchema.omit(...)` at `shared/schema.ts:629-641` means `InsertUser` includes it as optional — which the route relies on in Step 5.)

- [ ] **Step 2: Push the schema to the dev and test databases**

Run:
```bash
npm run db:push
bash scripts/setup-test-db.sh
```
Expected: both complete without an interactive "truncate table?" prompt (adding a nullable column needs no truncation).

- [ ] **Step 3: Write the failing test**

Create `tests/integration/ageAttestation.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

describe("18+ attestation at anonymous account creation", () => {
  it("rejects creation when ageAttested is missing", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "noattest", interests: ["coffee"] });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/18/);
  });

  it("rejects creation when ageAttested is not true", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "falseattest", interests: ["coffee"], ageAttested: false });
    expect(res.status).toBe(400);
  });

  it("creates the account and records age_attested_at when ageAttested is true", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "goodattest", interests: ["coffee"], ageAttested: true });
    expect(res.status).toBeLessThan(400);
    const [row] = await db.select().from(users).where(eq(users.id, res.body.user.id));
    expect(row.ageAttestedAt).toBeInstanceOf(Date);
  });
});
```

- [ ] **Step 4: Run the test to verify it fails**

Run: `npx vitest run tests/integration/ageAttestation.test.ts`
Expected: FAIL — creation currently succeeds without attestation and `age_attested_at` is `null`.

- [ ] **Step 5: Implement route validation + persistence**

(a) In `server/routes.ts:1297`, add `ageAttested` to the destructure:
```ts
      const { username, ageRange, gender, bio, interests, latitude, longitude, country, city, inviteCode, ageAttested } = req.body;
```

(b) Add a validation guard alongside the existing `400` guards (immediately after the `startTime`/destructure block, before the username-uniqueness work — anywhere in `server/routes.ts:1298-1362` is fine as long as it precedes the `createUser` call):
```ts
      // 18+ attestation is mandatory at account creation (open-to-all-ages launch posture). See spec §D1.
      if (ageAttested !== true) {
        return res.status(400).json({ message: 'You must confirm you are 18 or older to continue' });
      }
```

(c) In the `storage.createUser({...})` call at `server/routes.ts:1400-1410`, add `ageAttestedAt`. Change the tail of the object literal from:
```ts
        city: city !== null && city !== undefined ? city : null,
        isRegistered: false
      });
```
to:
```ts
        city: city !== null && city !== undefined ? city : null,
        isRegistered: false,
        ageAttestedAt: new Date()
      });
```

- [ ] **Step 6: Run the new test to verify it passes**

Run: `npx vitest run tests/integration/ageAttestation.test.ts`
Expected: PASS (all three cases).

- [ ] **Step 7: Fix existing endpoint callers**

The endpoint now requires `ageAttested`. Update the existing helper in `tests/integration/auth-session.test.ts:86-90`:
```ts
async function createAnonUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"], ageAttested: true });
  return res;
}
```
Then find any other test that posts to the endpoint and add `ageAttested: true` to its `.send(...)`:
```bash
grep -rn "api/users/anonymous" tests/
```
(The `tests/helpers/auth.ts#createAuthedUser` helper calls `storage.createUser` directly, bypassing the route — it does NOT need changing.)

- [ ] **Step 8: Run the full suite**

Run: `npm test`
Expected: PASS (no regressions). (`POST /api/users/anonymous` is wrapped by `createUserLimiter` at `server/routes.ts:1294`. The existing suite already hits the endpoint repeatedly without tripping it, so no mitigation is included here — but if you see `429`s where a `400`/`2xx` is expected, that limiter is the cause.)

- [ ] **Step 9: Commit**

```bash
git add shared/schema.ts server/routes.ts tests/integration/ageAttestation.test.ts tests/integration/auth-session.test.ts
git commit -m "feat(auth): require 18+ attestation at anonymous account creation"
```

---

### Task 2: `hasVoiceAccess` entitlement policy

**Files:**
- Modify: `server/entitlements.ts` (append a function; file currently ends at line 64)
- Create: `tests/unit/hasVoiceAccess.test.ts`

**Interfaces:**
- Produces: `hasVoiceAccess(user: Pick<User, "id">): boolean` — the single source of truth for voice access; returns `false` in Phase 1.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/hasVoiceAccess.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { hasVoiceAccess } from "../../server/entitlements";

describe("hasVoiceAccess (Phase 1: voice disabled)", () => {
  it("returns false for a normal user", () => {
    expect(hasVoiceAccess({ id: "u1" })).toBe(false);
  });

  it("returns false regardless of the user (voice is NOT gated on Pro)", () => {
    // In Phase 2 this checks a payment-derived voiceUnlocked flag, never isPro().
    expect(hasVoiceAccess({ id: "u2" })).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/unit/hasVoiceAccess.test.ts`
Expected: FAIL — `hasVoiceAccess` is not exported.

- [ ] **Step 3: Implement the function**

Append to `server/entitlements.ts` (after the `effectiveSelfEntitlement` function, at end of file):

```ts

/**
 * Does the user have access to voice notes? Phase 1: always false — voice ships
 * disabled because the only grantor (a completed fiat payment) does not exist yet.
 * Deliberately NOT gated on isPro()/hasProAccess(): in Phase 2 this will check a
 * payment-derived `voiceUnlocked` entitlement, not Pro-ness. See spec §7.2 / §4a.
 */
export function hasVoiceAccess(_user: Pick<User, "id">): boolean {
  return false;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/unit/hasVoiceAccess.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/entitlements.ts tests/unit/hasVoiceAccess.test.ts
git commit -m "feat(entitlements): add hasVoiceAccess (Phase 1 voice kill-switch)"
```

---

### Task 3: Fail-close both server voice paths

**Files:**
- Modify: `server/voiceNoteWebSocket.ts:16-24` (add to `VoiceNoteDeps`), `:91-164` (gate in `handleVoiceNoteWsMessage`)
- Modify: `server/routes.ts` (import `hasVoiceAccess`; wire `voiceNoteDeps.hasVoiceAccess` at `:82-93`; audio gate in `sendMessage` at `:371`)
- Modify: `tests/unit/voiceNoteWebSocket.test.ts:8-20` (`makeDeps` default + new case)

**Interfaces:**
- Consumes: `hasVoiceAccess` from `./entitlements` (Task 2).
- Produces: `VoiceNoteDeps.hasVoiceAccess: (userId: string) => boolean`.

- [ ] **Step 1: Extend `VoiceNoteDeps`**

In `server/voiceNoteWebSocket.ts`, add a field to the `VoiceNoteDeps` interface (the interface at `:16-24`):

```ts
  /** Phase-1 voice kill-switch: false ⇒ reject all signaling (fail closed). See spec §4a. */
  hasVoiceAccess: (userId: string) => boolean;
```

- [ ] **Step 2: Update the test's `makeDeps` to default the new field**

In `tests/unit/voiceNoteWebSocket.test.ts`, add `hasVoiceAccess: () => true` to the `deps` object inside `makeDeps` (so existing cases exercise the enabled path), just before the `...overrides` spread:

```ts
    getSender: async (id) => ({ id, username: "Alice" }) as any,
    hasVoiceAccess: () => true,
    ...overrides,
```

- [ ] **Step 3: Write the failing test**

Add this case to `tests/unit/voiceNoteWebSocket.test.ts`:

```ts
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
```

- [ ] **Step 4: Run to verify it fails**

Run: `npx vitest run tests/unit/voiceNoteWebSocket.test.ts`
Expected: FAIL — with no gate, the `OFFER` is relayed to `recv-1`, so `sent` contains the relayed offer, not a lone `UNAVAILABLE`.

- [ ] **Step 5: Add the signaling gate**

In `server/voiceNoteWebSocket.ts#handleVoiceNoteWsMessage`, insert the gate immediately after the `toUserId`/`offerId` type guard (the existing `if (typeof toUserId !== "string" || typeof offerId !== "string") return true;` line) and before the `switch (message.type)`:

```ts
  if (typeof toUserId !== "string" || typeof offerId !== "string") return true; // consumed but invalid

  // Phase-1 voice kill-switch. Voice ships disabled (no fiat-payment grantor yet), so
  // fail closed: appear unavailable and never register or relay any signaling. See spec §4a.
  if (!deps.hasVoiceAccess(userId)) {
    deps.send(userId, { type: VOICE_NOTE_WS.UNAVAILABLE, offerId, reason: "offline" });
    return true;
  }

  switch (message.type) {
```

- [ ] **Step 6: Run to verify it passes**

Run: `npx vitest run tests/unit/voiceNoteWebSocket.test.ts`
Expected: PASS (new case + all existing cases, which now default `hasVoiceAccess: () => true`).

- [ ] **Step 7: Wire the real dependency + gate the audio path in `server/routes.ts`**

(a) Import `hasVoiceAccess`. Add it to the existing `./entitlements` import (the one providing `effectiveSelfEntitlement`); if none is convenient, add:
```ts
import { hasVoiceAccess } from "./entitlements";
```

(b) In the `voiceNoteDeps` object (`server/routes.ts:82-93`), add the wiring (after the `getSender` entry):
```ts
    getSender: async (id) => {
      const u = await storage.getUser(id);
      return { id, username: u?.username ?? "Unknown" };
    },
    hasVoiceAccess: (userId: string) => hasVoiceAccess({ id: userId }),
  };
```

(c) Gate the legacy store-and-forward audio path. In the `sendMessage` handler, immediately after `const isAudioMessage = messageType === 'audio';` (`server/routes.ts:371`):
```ts
          const isAudioMessage = messageType === 'audio';

          // Phase-1 voice kill-switch for the legacy audio-message path. Fail closed. See spec §4a.
          if (isAudioMessage && !hasVoiceAccess(authenticatedUser)) {
            ws.send(JSON.stringify({ type: 'error', message: 'Voice messages are currently unavailable' }));
            return;
          }
```

- [ ] **Step 8: Type-check and run the suite**

Run: `npm run check && npm test`
Expected: PASS. Note: the inline audio gate in Step 7(c) lives inside the `ws.on('message')` handler; this repo has **no real-socket WS test harness** (all WS tests call handler functions directly), so that one-line guard is verified by the type-check plus code review — it reuses the same unit-tested `hasVoiceAccess` policy as the (tested) signaling gate.

- [ ] **Step 9: Commit**

```bash
git add server/voiceNoteWebSocket.ts server/routes.ts tests/unit/voiceNoteWebSocket.test.ts
git commit -m "feat(voice): fail-close voice signaling and audio messages server-side"
```

---

### Task 4: Web — hide the voice affordance behind a flag

**Files:**
- Modify: `client/src/vite-env.d.ts:19-24` (add env var to `ImportMetaEnv`)
- Create: `client/src/lib/voiceNote/voiceFeature.ts`
- Modify: `client/src/components/chat/ChatWindow.tsx` (gate the `VoiceNoteComposerButton` render site)
- Modify: `.env.example` (document the flag)

**Interfaces:**
- Produces: `isVoiceNotesEnabled(): boolean` — reads `import.meta.env.VITE_ENABLE_VOICE_NOTES`.

- [ ] **Step 1: Declare the env var**

In `client/src/vite-env.d.ts`, add to the `ImportMetaEnv` interface:
```ts
interface ImportMetaEnv {
  readonly VITE_GA4_MEASUREMENT_ID?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_ENABLE_VOICE_NOTES?: string;
  // Add other environment variables here as needed
}
```

- [ ] **Step 2: Create the flag helper**

Create `client/src/lib/voiceNote/voiceFeature.ts`:
```ts
/**
 * Voice notes ship OFF at launch (Phase 1) — the only grantor (a completed fiat
 * payment) doesn't exist yet. Enabled only when VITE_ENABLE_VOICE_NOTES === "true".
 */
export function isVoiceNotesEnabled(): boolean {
  return import.meta.env.VITE_ENABLE_VOICE_NOTES === "true";
}
```

- [ ] **Step 3: Gate the render site**

Locate where the composer button is rendered:
```bash
grep -n "VoiceNoteComposerButton" client/src/components/chat/ChatWindow.tsx
```
Add the import at the top of `ChatWindow.tsx`:
```tsx
import { isVoiceNotesEnabled } from "@/lib/voiceNote/voiceFeature";
```
Wrap the existing `<VoiceNoteComposerButton ... />` usage so it only renders when enabled (preserve the exact props already passed):
```tsx
{isVoiceNotesEnabled() && <VoiceNoteComposerButton toUserId={/* keep existing prop */} />}
```
(Gating at the render site — rather than inside the component — keeps the `useVoiceNote` hook from mounting at all, avoiding a rules-of-hooks early-return.)

- [ ] **Step 4: Document the flag**

In `.env.example`, add:
```
# Web voice notes are OFF until Phase 2 (fiat payment). Set to "true" to enable.
VITE_ENABLE_VOICE_NOTES=false
```

- [ ] **Step 5: Verify**

Run: `npm run check`
Expected: type-check passes.
Manual: `npm run dev`, open a chat with the flag unset → the mic/record button is absent. (This repo's Vitest `include` is `tests/**` only — there is no web-component test harness — so this UI gate is verified by type-check + manual smoke.)

- [ ] **Step 6: Commit**

```bash
git add client/src/vite-env.d.ts client/src/lib/voiceNote/voiceFeature.ts client/src/components/chat/ChatWindow.tsx .env.example
git commit -m "feat(web): hide voice-note affordance behind VITE_ENABLE_VOICE_NOTES (off)"
```

---

### Task 5: Web — required 18+ checkbox at signup

**Files:**
- Modify: `client/src/components/onboarding/LandingPage.tsx:33-41` (props), `:55-62` (state), `:66-84` (submit), `:262-276` (checkbox UI + button)
- Modify: `client/src/pages/home.tsx:26-32` (landingData type), `:35-59` (mutation type), `:84-90` (handler param), `:106-117` (mutate call)

**Interfaces:**
- Consumes: the `POST /api/users/anonymous` contract from Task 1 (`ageAttested` required).
- Produces: `onStartBrewing` payload now carries `ageAttested: boolean`, threaded to the creation request body.

- [ ] **Step 1: Extend the LandingPage prop contract**

In `client/src/components/onboarding/LandingPage.tsx:33-41`:
```tsx
interface LandingPageProps {
  onStartBrewing: (userData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
  }) => void;
}
```

- [ ] **Step 2: Add attestation state**

Near the other `useState` declarations (`client/src/components/onboarding/LandingPage.tsx:55-62`):
```tsx
  const [ageAttested, setAgeAttested] = useState(false);
```

- [ ] **Step 3: Gate submit and include the flag in the payload**

Replace `handleStartBrewing` (`client/src/components/onboarding/LandingPage.tsx:73-84`):
```tsx
  const handleStartBrewing = () => {
    if (selectedInterests.length < 2 || !ageAttested) return;

    onStartBrewing({
      username,
      ageRange: ageRange || undefined,
      gender: gender || undefined,
      lookingFor: lookingFor.trim() || undefined,
      interests: selectedInterests,
      ageAttested,
    });
  };
```

- [ ] **Step 4: Add the checkbox UI and disable the button until checked**

In the CTA block (`client/src/components/onboarding/LandingPage.tsx:262-276`), insert the checkbox just before the `<Button>` and update its `disabled`:
```tsx
        {/* 18+ attestation (required) */}
        <label htmlFor="age-attest" className="mb-3 flex items-start gap-2 text-left">
          <input
            id="age-attest"
            type="checkbox"
            checked={ageAttested}
            onChange={(e) => setAgeAttested(e.target.checked)}
            data-testid="checkbox-age-attest"
            className="mt-1"
          />
          <span className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground">
            I confirm I am 18 years of age or older.
          </span>
        </label>
        <Button
          onClick={handleStartBrewing}
          disabled={selectedInterests.length < 2 || !ageAttested}
          className="flex h-auto w-full items-center justify-center gap-2 rounded-md bg-primary py-4 text-primary-foreground hover:bg-crema-deep"
          data-testid="button-start-brewing"
        >
```

- [ ] **Step 5: Thread `ageAttested` through `home.tsx`**

(a) `landingData` state type (`client/src/pages/home.tsx:26-32`) — add `ageAttested: boolean;`.
(b) `createAnonymousUserMutation` `mutationFn` argument type (`client/src/pages/home.tsx:36-47`) — add `ageAttested: boolean;`.
(c) `handleLandingComplete` param type (`client/src/pages/home.tsx:84-90`) — add `ageAttested: boolean;`.
(d) the `createAnonymousUserMutation.mutate({...})` call (`client/src/pages/home.tsx:106-117`) — add the field:
```tsx
    createAnonymousUserMutation.mutate({
      username: landingData.username,
      ageRange: landingData.ageRange,
      gender: landingData.gender,
      bio: landingData.lookingFor,
      interests: landingData.interests,
      latitude: additionalData.latitude,
      longitude: additionalData.longitude,
      country: additionalData.country,
      city: additionalData.city,
      inviteCode: additionalData.inviteCode,
      ageAttested: landingData.ageAttested,
    });
```

- [ ] **Step 6: Verify**

Run: `npm run check`
Expected: type-check passes.
Manual: `npm run dev` → the "Start brewing" button stays disabled until the 18+ box is checked; completing signup sends `ageAttested: true` and the server accepts (per Task 1). (No web-component test harness — type-check + manual.)

- [ ] **Step 7: Commit**

```bash
git add client/src/components/onboarding/LandingPage.tsx client/src/pages/home.tsx
git commit -m "feat(web): require 18+ checkbox before anonymous signup"
```

---

### Task 6: Mobile — hide the voice affordance behind a flag

**Files:**
- Create: `mobile/src/config/features.ts`
- Modify: `mobile/src/components/MessageInput.tsx:128-138` (gate the mic render)

**Interfaces:**
- Produces: `VOICE_NOTES_ENABLED: boolean` (module const, `false` at launch).

- [ ] **Step 1: Create the mobile feature-flag module**

Create `mobile/src/config/features.ts`:
```ts
/**
 * App feature flags (mobile). Voice notes ship OFF at launch (Phase 1) — the only
 * grantor (a completed fiat payment) doesn't exist yet. Flip to true in Phase 2.
 * Follows the module-const config pattern in services/apiClient.ts.
 */
export const VOICE_NOTES_ENABLED = false;
```

- [ ] **Step 2: Gate the mic button**

In `mobile/src/components/MessageInput.tsx`, add the import near the top:
```tsx
import { VOICE_NOTES_ENABLED } from '../config/features';
```
Update the mic render condition (`mobile/src/components/MessageInput.tsx:128-138`):
```tsx
        {/* Mic button - only show if onSendAudio is provided AND voice is enabled */}
        {onSendAudio && VOICE_NOTES_ENABLED && (
          <IconButton
            icon="microphone"
            size={24}
            disabled={disabled}
            onPress={handleToggleRecording}
            iconColor={theme.colors.primary}
            style={styles.micButton}
          />
        )}
```
(The recording UI at `MessageInput.tsx:90-114` only renders while `isRecording`, which can no longer become true once the mic is hidden — no further change needed.)

- [ ] **Step 3: Verify**

Run: `cd mobile && npx tsc --noEmit`
Expected: type-check passes.
Manual: launch the app, open a chat → no mic button. (A jest test over a hardcoded `const === false` would be circular; manual verification is sufficient.)

- [ ] **Step 4: Commit**

```bash
git add mobile/src/config/features.ts mobile/src/components/MessageInput.tsx
git commit -m "feat(mobile): hide voice recorder behind VOICE_NOTES_ENABLED (off)"
```

---

### Task 7: Mobile — required 18+ checkbox + verify the creation path

**Files:**
- Modify: `mobile/src/screens/auth/LandingScreen.tsx:21-30` (payload type), `:55-60` (state), `:62-82` (submit + `canProceed`), `:259-275` (checkbox + button)
- Modify: `mobile/src/screens/auth/LandingContainer.tsx:10-30` (thread `ageAttested`)
- Investigate: the mobile anonymous-account creation call (see Step 5)

**Interfaces:**
- Consumes: the Task 1 server contract.
- Produces: `onStartBrewing` payload carries `ageAttested: boolean`, forwarded through navigation params.

- [ ] **Step 1: Extend the payload type + add state**

In `mobile/src/screens/auth/LandingScreen.tsx:21-30`, add `ageAttested: boolean;` to the `onStartBrewing` payload type. Add state near `:55-60`:
```tsx
  const [ageAttested, setAgeAttested] = useState(false);
```

- [ ] **Step 2: Gate submit**

Update `handleStartBrewing` and `canProceed` (`mobile/src/screens/auth/LandingScreen.tsx:70-82`):
```tsx
  const handleStartBrewing = () => {
    if (selectedInterests.length < 2 || !ageAttested) return;

    onStartBrewing({
      username,
      ageRange: ageRange || undefined,
      gender: gender || undefined,
      lookingFor: lookingFor.trim() || undefined,
      interests: selectedInterests,
      ageAttested,
    });
  };

  const canProceed = selectedInterests.length >= 2 && ageAttested;
```

- [ ] **Step 3: Add the checkbox (react-native-paper idiom)**

Ensure `Checkbox` is imported from `react-native-paper` (add it to the existing paper import in `LandingScreen.tsx`). Insert just before the Start button (`mobile/src/screens/auth/LandingScreen.tsx:259`):
```tsx
        <Checkbox.Item
          label="I confirm I am 18 years of age or older"
          status={ageAttested ? 'checked' : 'unchecked'}
          onPress={() => setAgeAttested(!ageAttested)}
          position="leading"
        />
        {/* Start Button */}
        <Button
          mode="contained"
          onPress={handleStartBrewing}
          disabled={!canProceed}
          style={styles.startButton}>
          Start Brewing Connections
        </Button>
```

- [ ] **Step 4: Forward `ageAttested` through the container**

In `mobile/src/screens/auth/LandingContainer.tsx:10-30`, add `ageAttested: boolean;` to the `userData` param type. The handler already forwards the whole `userData` into the `TermsOfService` navigation params, so no further change is needed there.

- [ ] **Step 5: Verify the mobile creation path enforces attestation**

The web POSTs `/api/users/anonymous` (Task 1 enforces it there). Mobile has no visible call to that endpoint. Locate where the mobile session/account is actually created:
```bash
grep -rn "users/anonymous\|createAnonymous\|sessionToken\|/api/users/profile\|/api/users/me" mobile/src
```
- If mobile **does** call `POST /api/users/anonymous`: thread `ageAttested: true` (from the navigation `userData`) into that request body so the server accepts it.
- If the account is created via a **different** endpoint (or server-side): record the exact path in this plan's notes and open a follow-up to enforce attestation there too. The Task 1 server guard is authoritative for whatever hits `/api/users/anonymous`; the mobile checkbox is the consent gate meanwhile.

- [ ] **Step 6: Verify (build)**

Run: `cd mobile && npx tsc --noEmit`
Expected: type-check passes.
Manual: the "Start Brewing Connections" button stays disabled until the 18+ box is checked.

- [ ] **Step 7: Commit**

```bash
git add mobile/src/screens/auth/LandingScreen.tsx mobile/src/screens/auth/LandingContainer.tsx
git commit -m "feat(mobile): require 18+ checkbox before onboarding"
```

---

### Task 8: Documentation

**Files:**
- Modify: `CLAUDE.md` (Environment Variables + a launch-posture note)
- Modify: `docs/01_development/06_api_and_websocket.md` (endpoint + voice behavior)
- Modify: `docs/superpowers/specs/2026-07-03-tiered-access-voice-monetization-design.md` (mark the baseline as implemented)

- [ ] **Step 1: Update `CLAUDE.md`**

- Under Environment Variables (Optional), add `VITE_ENABLE_VOICE_NOTES` (web; `"true"` enables voice notes; default off — voice ships disabled until Phase 2 fiat payment).
- Note the mobile `VOICE_NOTES_ENABLED` const in `mobile/src/config/features.ts`.
- Note that `POST /api/users/anonymous` now requires `ageAttested: true` and records `users.age_attested_at`.
- Note that voice (P2P signaling + legacy audio messages) is fail-closed server-side via `server/entitlements.ts#hasVoiceAccess` (returns `false` in Phase 1).

- [ ] **Step 2: Update the API/WebSocket doc**

In `docs/01_development/06_api_and_websocket.md`: document the `ageAttested` requirement on `POST /api/users/anonymous`, and that `voiceNote*` signaling and `sendMessage` audio messages return unavailable/error while `hasVoiceAccess` is `false`.

- [ ] **Step 3: Cross-reference the spec**

Add a one-line note to the spec (§4a) that the launch-safety baseline (attestation + voice-off) is implemented per `docs/superpowers/plans/2026-07-03-launch-safety-baseline.md`.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md docs/01_development/06_api_and_websocket.md docs/superpowers/specs/2026-07-03-tiered-access-voice-monetization-design.md
git commit -m "docs: 18+ attestation + voice-off launch baseline"
```

---

## Notes / out of scope

- **Pro via `FREE_PRO_UNTIL`** at launch is an ops/config decision (spec §4a), not a code change — not in this plan.
- **Text anti-abuse throttling, the SMS risk-based step-up, and the text-moderation/reporting pipeline** are separate follow-up plans (spec §7.3, §9).
- **Phase 2** (SSLCommerz fiat payment → `voiceUnlocked`, both-ends-paid audio, locked-teaser loop) is deferred until traction (spec §4a, §7.2). When it lands, `hasVoiceAccess` changes from the Phase-1 stub to a real per-user check and the client flags flip on.
