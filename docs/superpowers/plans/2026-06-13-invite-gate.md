# Invite Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gate account creation behind single-use, per-invitee invite codes for the closed beta, controlled by an env flag (off by default).

**Architecture:** A new `invite_codes` table; a small `server/inviteCodes.ts` module owning all code logic (gen/normalize/validate/atomic-claim/mint/list/revoke); two public endpoints (`/api/invite/required`, `/api/invite/validate`) plus an atomic claim inside `POST /api/users/anonymous`; a first `'invite'` onboarding step; and a `scripts/mintInviteCodes.ts` CLI. The gate is on only when `INVITE_GATE_ENABLED=true`.

**Tech Stack:** Express + Drizzle/Postgres, Vitest + supertest, React + Vite, `express-rate-limit`.

**Branch:** `feat/invite-gate` (created; spec committed). **Spec:** `docs/superpowers/specs/2026-06-13-invite-gate-design.md`.

---

## File Structure
- **Create:** `server/inviteCodes.ts` (all code logic + the gate flag), `scripts/mintInviteCodes.ts` (CLI), `tests/integration/inviteGate.test.ts`, `tests/unit/inviteCodes.test.ts`, `client/src/components/onboarding/InviteStep.tsx` (the input screen).
- **Modify:** `shared/schema.ts` (table + types), `server/security.ts` (limiter), `server/routes.ts` (3 endpoint touchpoints), `client/src/components/onboarding/OnboardingFlow.tsx` (new step), `client/src/pages/home.tsx` (thread `inviteCode`), docs + env.

---

## Task 1: `invite_codes` schema

**Files:**
- Modify: `shared/schema.ts`
- Test: (verified via Task 2's DB tests + `npm run check`)

- [ ] **Step 1: Add the table + types**

In `shared/schema.ts`, near the other tables (after `users`), add:

```ts
export const inviteCodes = pgTable("invite_codes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  code: varchar("code", { length: 16 }).notNull().unique(),
  label: text("label"),
  usedByUserId: uuid("used_by_user_id").references(() => users.id, { onDelete: "set null" }),
  usedAt: timestamp("used_at"),
  revoked: boolean("revoked").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type InviteCode = typeof inviteCodes.$inferSelect;
```

(Ensure `varchar`, `text`, `uuid`, `timestamp`, `boolean`, `sql` are already imported in the file — they are used by existing tables.)

- [ ] **Step 2: Push to the dev + test DBs**

```bash
DATABASE_URL=postgresql://user@localhost:5433/geowhisper npm run db:push   # creating a NEW table is prompt-free
bash scripts/setup-test-db.sh   # recreate the test DB with the new table
```
Expected: `invite_codes` created in both. (A new table is non-destructive → no interactive truncate prompt.)

- [ ] **Step 3: Typecheck + commit**

```bash
npm run check
git add shared/schema.ts
git commit -m "feat(invite-gate): invite_codes table

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: `server/inviteCodes.ts` module

**Files:**
- Create: `server/inviteCodes.ts`
- Test: `tests/unit/inviteCodes.test.ts` (pure helpers) + DB helpers covered in Task 4's integration tests

- [ ] **Step 1: Write the failing unit test**

Create `tests/unit/inviteCodes.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { generateCode, normalizeCode, formatCode, isInviteGateEnabled } from "../../server/inviteCodes";

describe("invite code helpers", () => {
  it("generateCode is 8 chars from the ambiguity-free alphabet", () => {
    for (let i = 0; i < 50; i++) {
      const c = generateCode();
      expect(c).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
      expect(c).not.toMatch(/[OIL01]/);
    }
  });
  it("normalizeCode uppercases and strips non-alphanumerics (incl. the display hyphen)", () => {
    expect(normalizeCode("fa3k-9q2m")).toBe("FA3K9Q2M");
    expect(normalizeCode("  ab cd ef gh ")).toBe("ABCDEFGH");
  });
  it("formatCode inserts the display hyphen", () => {
    expect(formatCode("FA3K9Q2M")).toBe("FA3K-9Q2M");
  });
  it("isInviteGateEnabled reflects the env flag", () => {
    const prev = process.env.INVITE_GATE_ENABLED;
    process.env.INVITE_GATE_ENABLED = "true";
    expect(isInviteGateEnabled()).toBe(true);
    process.env.INVITE_GATE_ENABLED = "false";
    expect(isInviteGateEnabled()).toBe(false);
    delete process.env.INVITE_GATE_ENABLED;
    expect(isInviteGateEnabled()).toBe(false);
    if (prev !== undefined) process.env.INVITE_GATE_ENABLED = prev;
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/unit/inviteCodes.test.ts`
Expected: FAIL — module `../../server/inviteCodes` does not exist.

- [ ] **Step 3: Implement the module**

Create `server/inviteCodes.ts`:

```ts
import { randomInt } from "crypto";
import { and, eq, isNull, desc } from "drizzle-orm";
import { db } from "./db";
import { inviteCodes, users } from "../shared/schema";

// Ambiguity-free: no 0, O, 1, I, L.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** True when the closed-beta invite gate is on. Off unless explicitly enabled. */
export function isInviteGateEnabled(): boolean {
  return process.env.INVITE_GATE_ENABLED === "true";
}

/** 8 chars from the ambiguity-free alphabet (stored normalized, no hyphen). */
export function generateCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** Uppercase + strip anything that isn't A-Z/0-9 (removes the display hyphen/spaces). */
export function normalizeCode(raw: string): string {
  return (raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Display form: XXXX-XXXX. */
export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const CLAIMABLE = (code: string) =>
  and(eq(inviteCodes.code, code), eq(inviteCodes.revoked, false), isNull(inviteCodes.usedByUserId), isNull(inviteCodes.usedAt));

/** Read-only validity check (no consume). `code` must already be normalized. */
export async function isCodeValid(code: string): Promise<boolean> {
  if (!code) return false;
  const [row] = await db.select({ id: inviteCodes.id }).from(inviteCodes).where(CLAIMABLE(code)).limit(1);
  return !!row;
}

/** Atomically claim a code for a user. Returns true iff a claimable row matched. `code` normalized. */
export async function claimInviteCode(code: string, userId: string): Promise<boolean> {
  if (!code) return false;
  const claimed = await db.update(inviteCodes)
    .set({ usedByUserId: userId, usedAt: new Date() })
    .where(CLAIMABLE(code))
    .returning({ id: inviteCodes.id });
  return claimed.length > 0;
}

/** Mint N codes (optionally labelled); returns the normalized codes. */
export async function mintCodes(count: number, label?: string): Promise<string[]> {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const code = generateCode();
    await db.insert(inviteCodes).values({ code, label: label ?? null });
    codes.push(code);
  }
  return codes;
}

/** List all codes with status + which username (if any) used them. */
export async function listCodes(): Promise<Array<{ code: string; status: string; usedBy: string | null; createdAt: Date }>> {
  const rows = await db
    .select({
      code: inviteCodes.code,
      revoked: inviteCodes.revoked,
      usedByUserId: inviteCodes.usedByUserId,
      createdAt: inviteCodes.createdAt,
      username: users.username,
    })
    .from(inviteCodes)
    .leftJoin(users, eq(users.id, inviteCodes.usedByUserId))
    .orderBy(desc(inviteCodes.createdAt));
  return rows.map((r) => ({
    code: r.code,
    status: r.revoked ? "revoked" : r.usedByUserId ? "used" : "unused",
    usedBy: r.username ?? null,
    createdAt: r.createdAt,
  }));
}

/** Revoke an unused code. Returns true if a row was changed. `code` normalized. */
export async function revokeCode(code: string): Promise<boolean> {
  const updated = await db.update(inviteCodes)
    .set({ revoked: true })
    .where(and(eq(inviteCodes.code, code), isNull(inviteCodes.usedByUserId)))
    .returning({ id: inviteCodes.id });
  return updated.length > 0;
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npm test -- tests/unit/inviteCodes.test.ts`
Expected: 4 tests PASS.

- [ ] **Step 5: Typecheck + commit**

```bash
npm run check
git add server/inviteCodes.ts tests/unit/inviteCodes.test.ts
git commit -m "feat(invite-gate): code module (gen/normalize/validate/claim/mint/list/revoke)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Public endpoints (`required`, `validate`) + limiter

**Files:**
- Modify: `server/security.ts` (new limiter), `server/routes.ts` (two routes)
- Test: `tests/integration/inviteGate.test.ts` (create)

- [ ] **Step 1: Write the failing test**

Create `tests/integration/inviteGate.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { inviteCodes } from "@shared/schema";
import { mintCodes } from "../../server/inviteCodes";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });
afterEach(() => { delete process.env.INVITE_GATE_ENABLED; });

describe("GET /api/invite/required", () => {
  it("reflects INVITE_GATE_ENABLED", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    expect((await request(app).get("/api/invite/required")).body).toEqual({ required: true });
    process.env.INVITE_GATE_ENABLED = "false";
    expect((await request(app).get("/api/invite/required")).body).toEqual({ required: false });
  });
});

describe("POST /api/invite/validate", () => {
  it("valid unused code -> {valid:true}; unknown -> {valid:false}", async () => {
    const [code] = await mintCodes(1, "t");
    expect((await request(app).post("/api/invite/validate").send({ code })).body).toEqual({ valid: true });
    expect((await request(app).post("/api/invite/validate").send({ code: "ZZZZ9999" })).body).toEqual({ valid: false });
  });
  it("accepts the hyphenated display form", async () => {
    const [code] = await mintCodes(1);
    const display = `${code.slice(0,4)}-${code.slice(4)}`;
    expect((await request(app).post("/api/invite/validate").send({ code: display })).body).toEqual({ valid: true });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/inviteGate.test.ts`
Expected: FAIL — routes return 404 (not yet defined).

- [ ] **Step 3: Add the limiter**

In `server/security.ts`, alongside the other limiters, add:

```ts
export const inviteValidateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please slow down." },
});
```
(Match the exact option style used by the existing `createUserLimiter` in this file — copy its shape if the options differ.)

- [ ] **Step 4: Add the routes**

In `server/routes.ts`, near the other public routes, add (import `isInviteGateEnabled, isCodeValid, normalizeCode` from `./inviteCodes` and `inviteValidateLimiter` from `./security`):

```ts
  app.get('/api/invite/required', (_req, res) => {
    res.json({ required: isInviteGateEnabled() });
  });

  app.post('/api/invite/validate', inviteValidateLimiter, async (req, res) => {
    try {
      const { code } = req.body ?? {};
      if (typeof code !== 'string') return res.status(400).json({ message: 'code is required' });
      // When the gate is off the step is never shown; treat any input as fine.
      if (!isInviteGateEnabled()) return res.json({ valid: true });
      res.json({ valid: await isCodeValid(normalizeCode(code)) });
    } catch (error) {
      console.error('Invite validate error:', error);
      res.status(500).json({ message: 'Failed to validate code' });
    }
  });
```

- [ ] **Step 5: Run to verify pass**

Run: `npm test -- tests/integration/inviteGate.test.ts`
Expected: the `required` + `validate` tests PASS.

- [ ] **Step 6: Typecheck + commit**

```bash
npm run check
git add server/security.ts server/routes.ts tests/integration/inviteGate.test.ts
git commit -m "feat(invite-gate): /api/invite/required + /api/invite/validate

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Gate `POST /api/users/anonymous` (atomic claim)

**Files:**
- Modify: `server/routes.ts` (the `/api/users/anonymous` handler, starts ~line 1292; `storage.createUser({...})` call inside it)
- Test: extend `tests/integration/inviteGate.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/inviteGate.test.ts`:

```ts
import { eq } from "drizzle-orm";

async function signup(body: any) {
  return request(app).post("/api/users/anonymous").send(body);
}

describe("POST /api/users/anonymous — invite gate", () => {
  it("gate OFF: no code required (unchanged behavior)", async () => {
    const r = await signup({ username: "nogate_user", interests: [] });
    expect(r.status).toBe(200);
  });

  it("gate ON: valid code -> 200 and the code is claimed by the new user", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1, "alice");
    const r = await signup({ username: "gated_user", interests: [], inviteCode: code });
    expect(r.status).toBe(200);
    const userId = r.body.user.id;
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(row.usedByUserId).toBe(userId);
    expect(row.usedAt).not.toBeNull();
  });

  it("gate ON: missing code -> 403, no account", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    expect((await signup({ username: "nocode", interests: [] })).status).toBe(403);
  });

  it("gate ON: already-used code -> 403", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    expect((await signup({ username: "first", interests: [], inviteCode: code })).status).toBe(200);
    expect((await signup({ username: "second", interests: [], inviteCode: code })).status).toBe(403);
  });

  it("gate ON: revoked code -> 403", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    await db.update(inviteCodes).set({ revoked: true }).where(eq(inviteCodes.code, code));
    expect((await signup({ username: "revuser", interests: [], inviteCode: code })).status).toBe(403);
  });

  it("gate ON: concurrent signups with one code -> exactly one wins", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    const results = await Promise.all([
      signup({ username: "race_a", interests: [], inviteCode: code }),
      signup({ username: "race_b", interests: [], inviteCode: code }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 403]);
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(row.usedByUserId).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tests/integration/inviteGate.test.ts`
Expected: the new gate tests FAIL (no gating yet — gate-ON cases currently 200/whatever).

- [ ] **Step 3: Gate the handler**

In `server/routes.ts`, in the `/api/users/anonymous` handler: (a) add `inviteCode` to the destructured `req.body`; (b) BEFORE `storage.createUser(...)`, when the gate is on, pre-check the code; (c) immediately AFTER `const user = await storage.createUser({...})` and BEFORE the session is created, atomically claim and roll back on failure. Import `isInviteGateEnabled, normalizeCode, isCodeValid, claimInviteCode` from `./inviteCodes`, `inviteCodes`/`users`+`eq` as needed (or add a `storage.deleteUserById`—see below).

Add near the top of the handler body (after the existing `const { ... } = req.body;`, add `inviteCode` to that destructure), then:

```ts
      // Closed-beta invite gate (no-op unless INVITE_GATE_ENABLED=true).
      const gateOn = isInviteGateEnabled();
      const normalizedInvite = gateOn ? normalizeCode(String(inviteCode ?? '')) : '';
      if (gateOn) {
        if (!normalizedInvite || !(await isCodeValid(normalizedInvite))) {
          return res.status(403).json({ message: 'A valid invite code is required.' });
        }
      }
```

Then immediately after `const user = await storage.createUser({ ... });`:

```ts
      // Atomically claim the invite code for this user; on a lost race, undo the user.
      if (gateOn) {
        const claimed = await claimInviteCode(normalizedInvite, user.id);
        if (!claimed) {
          await db.delete(users).where(eq(users.id, user.id));
          return res.status(403).json({ message: 'A valid invite code is required.' });
        }
      }
```

(Use the module-level `db` + `users` table + `eq` already imported in routes.ts for the compensating delete; the just-created user has no content/session yet, so a direct row delete is safe.)

- [ ] **Step 4: Run to verify pass**

Run: `npm test -- tests/integration/inviteGate.test.ts`
Expected: ALL invite-gate tests PASS (off + on + race).

- [ ] **Step 5: Typecheck + commit**

```bash
npm run check
git add server/routes.ts tests/integration/inviteGate.test.ts
git commit -m "feat(invite-gate): claim invite code on account creation (gate-flagged)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 5: CLI — `scripts/mintInviteCodes.ts`

**Files:**
- Create: `scripts/mintInviteCodes.ts`

- [ ] **Step 1: Write the script**

Create `scripts/mintInviteCodes.ts` (mirrors `scripts/createAdmin.ts` conventions):

```ts
#!/usr/bin/env tsx
/**
 * Mint / list / revoke closed-beta invite codes.
 * Needs DATABASE_URL in the env (tsx does not auto-load .env):
 *   DATABASE_URL=postgresql://... npx tsx scripts/mintInviteCodes.ts --count 10 --label "june-friends"
 *   DATABASE_URL=postgresql://... npx tsx scripts/mintInviteCodes.ts --list
 *   DATABASE_URL=postgresql://... npx tsx scripts/mintInviteCodes.ts --revoke FA3K-9Q2M
 */
import { mintCodes, listCodes, revokeCode, formatCode, normalizeCode } from "../server/inviteCodes";

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function has(flag: string): boolean {
  return process.argv.includes(flag);
}

async function main() {
  if (has("--list")) {
    const rows = await listCodes();
    if (rows.length === 0) { console.log("No invite codes."); return; }
    for (const r of rows) {
      console.log(`${formatCode(r.code)}  ${r.status.padEnd(7)}  ${r.usedBy ?? "-"}  ${r.createdAt.toISOString().slice(0, 10)}`);
    }
    console.log(`\n${rows.length} code(s).`);
    return;
  }
  const revoke = arg("--revoke");
  if (revoke) {
    const ok = await revokeCode(normalizeCode(revoke));
    console.log(ok ? `Revoked ${revoke}.` : `No unused code matched ${revoke} (already used or unknown).`);
    return;
  }
  const count = parseInt(arg("--count") || "", 10);
  if (!count || count < 1) {
    console.error("Usage: --count N [--label \"...\"] | --list | --revoke CODE");
    process.exit(1);
  }
  const codes = await mintCodes(count, arg("--label"));
  console.log(`Minted ${codes.length} invite code(s):\n`);
  codes.forEach((c) => console.log(`  ${formatCode(c)}`));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Smoke-test against the dev DB**

```bash
DATABASE_URL=postgresql://user@localhost:5433/geowhisper npx tsx scripts/mintInviteCodes.ts --count 2 --label smoke
DATABASE_URL=postgresql://user@localhost:5433/geowhisper npx tsx scripts/mintInviteCodes.ts --list
```
Expected: 2 codes minted + printed; `--list` shows them as `unused`. (Clean them up after if desired: `--revoke <code>` or psql.)

- [ ] **Step 3: Commit**

```bash
npm run check
git add scripts/mintInviteCodes.ts
git commit -m "feat(invite-gate): mint/list/revoke CLI

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 6: Client onboarding — `'invite'` step (browser-tested)

No automated test (browser flow). Verify with `npm run check` + `npm run build` and the manual steps below.

**Files:**
- Create: `client/src/components/onboarding/InviteStep.tsx`
- Modify: `client/src/components/onboarding/OnboardingFlow.tsx`, `client/src/pages/home.tsx`

- [ ] **Step 1: Create the invite screen**

Create `client/src/components/onboarding/InviteStep.tsx` — a single input that validates on submit and reports the (normalized) code up:

```tsx
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowRight, Loader2 } from 'lucide-react';
import { ThemeToggle } from '@/components/ThemeToggle';

export function InviteStep({ onValid }: { onValid: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const submit = async () => {
    setError('');
    setChecking(true);
    try {
      const res = await fetch('/api/invite/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (data.valid) onValid(code.trim());
      else setError('That invite code is not valid. Check it and try again.');
    } catch {
      setError('Could not check the code. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex h-screen w-full max-w-md flex-col px-5 pb-8">
        <header className="flex items-center justify-between pt-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">invite only</div>
          <ThemeToggle />
        </header>
        <div className="flex flex-1 flex-col justify-center gap-4">
          <h1 className="font-display text-2xl font-medium">You're invited</h1>
          <p className="text-sm text-muted-foreground">
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </p>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) submit(); }}
            placeholder="ABCD-1234"
            autoCapitalize="characters"
            className="text-center font-mono text-lg tracking-widest"
            data-testid="input-invite-code"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button onClick={submit} disabled={!code.trim() || checking} className="gap-2 rounded-md py-4 text-base">
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Continue <ArrowRight className="h-4 w-4" /></>}
          </Button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Wire it into the step machine**

In `client/src/components/onboarding/OnboardingFlow.tsx`:
- Import `InviteStep` and `useEffect` (if not present).
- Widen the step type to include `'invite'`: `useState<'invite' | 'terms' | 'location'>('terms')`.
- Add invite-code state: `const [inviteCode, setInviteCode] = useState<string>('');`
- On mount, decide the first step from the gate:
```tsx
useEffect(() => {
  fetch('/api/invite/required', { credentials: 'include' })
    .then((r) => r.json())
    .then((d) => { if (d.required) setStep('invite'); })
    .catch(() => {/* gate unknown -> default to terms (fail-open client-side; server still enforces) */});
}, []);
```
- Render the invite step before the terms branch:
```tsx
if (step === 'invite') {
  return <InviteStep onValid={(code) => { setInviteCode(code); setStep('terms'); }} />;
}
```
- When the onboarding finally submits the account-creation payload (the place that builds the user object passed up to `home.tsx`), include `inviteCode` in that object. (Find where the collected onboarding data is handed to the parent / the create call — thread `inviteCode` through alongside username/interests/location.)

- [ ] **Step 3: Accept `inviteCode` in the signup mutation**

In `client/src/pages/home.tsx`, extend the `createAnonymousUserMutation` `mutationFn` input type to include `inviteCode?: string;` (it is already forwarded verbatim to `POST /api/users/anonymous`, so no body change is needed beyond the type + ensuring the onboarding passes it through).

- [ ] **Step 4: Typecheck + build**

```bash
npm run check && npm run build
```
Expected: both PASS.

- [ ] **Step 5: Manual verification (record results)**

With the dev server running and `INVITE_GATE_ENABLED=true`, mint a code (Task 5), open the app:
1. The first screen is the invite step; a wrong code shows the inline error and does not advance.
2. The minted code advances to Terms → Location → account created; the code is now `used` (`--list`).
3. Restart with the flag unset → onboarding starts at Terms (no invite step), signup works without a code.

- [ ] **Step 6: Commit**

```bash
git add client/src/components/onboarding/InviteStep.tsx client/src/components/onboarding/OnboardingFlow.tsx client/src/pages/home.tsx
git commit -m "feat(invite-gate): invite-code onboarding step (gate-driven)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 7: Docs + env + checklist

**Files:**
- Modify: `.env.production.example`, `.env.example`, `CLAUDE.md`, `docs/01_development/06_api_and_websocket.md`, `docs/03_hosting/07_go_live_checklist.md`

- [ ] **Step 1: Env examples**

Append to `.env.example` and `.env.production.example`:
```bash
# Closed-beta invite gate. When "true", account creation requires a valid invite
# code (mint with scripts/mintInviteCodes.ts). Unset/anything-else = OFF (open signup).
INVITE_GATE_ENABLED=true
```
(In `.env.example` leave it commented `# INVITE_GATE_ENABLED=true`; in `.env.production.example` set it to `true` since the beta needs it.)

- [ ] **Step 2: CLAUDE.md**

Under **Environment Variables → Optional**, add `INVITE_GATE_ENABLED` (closed-beta gate on `POST /api/users/anonymous`; off by default; mint codes with `scripts/mintInviteCodes.ts`). Under **Development Commands**, add the mint/list/revoke command.

- [ ] **Step 3: API doc**

In `docs/01_development/06_api_and_websocket.md`, document `GET /api/invite/required`, `POST /api/invite/validate`, and the `inviteCode` field on `POST /api/users/anonymous` (required when the gate is on → 403 otherwise).

- [ ] **Step 4: Go-live checklist**

In `docs/03_hosting/07_go_live_checklist.md`, add under section 1 (env): `☐ Set INVITE_GATE_ENABLED=true and mint invite codes (scripts/mintInviteCodes.ts) — distribute one per invitee.`

- [ ] **Step 5: Commit**

```bash
git add .env.example .env.production.example CLAUDE.md docs/01_development/06_api_and_websocket.md docs/03_hosting/07_go_live_checklist.md
git commit -m "docs(invite-gate): env, CLAUDE.md, API doc, go-live checklist

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 8: Full suite green + PR

- [ ] **Step 1:** `npm run check && npm run lint && npm test` — all pass (expect 373 + the new invite tests; gate defaults off so existing anon-signup tests are unaffected).
- [ ] **Step 2:** `npm run build` — succeeds.
- [ ] **Step 3:** Confirm OFF-by-default: with `INVITE_GATE_ENABLED` unset, `POST /api/users/anonymous` with no code still 200s (covered by the gate-off test).
- [ ] **Step 4 (when the user asks):** push + open the PR.

```bash
git push -u origin feat/invite-gate
gh pr create --base main --title "feat: closed-beta invite gate" --body "<summary + test plan + 'set INVITE_GATE_ENABLED=true + mint codes' note>"
```

---

## Self-Review (completed during planning)

- **Spec coverage:** schema (Task 1), module incl. gate flag + gen/normalize/validate/claim/mint/list/revoke (Task 2), required + validate endpoints + rate-limit (Task 3), atomic claim on signup + race/used/revoked/missing/off (Task 4), CLI (Task 5), onboarding step + thread-through + gate-driven first step (Task 6), docs/env/checklist (Task 7), suite-green + off-by-default (Task 8). ✔ All spec sections map to a task.
- **Placeholder scan:** every code step shows real code; the one discovery point (the onboarding submit call site that builds the create payload — Task 6 Step 2) is an explicit locate-and-thread instruction, not a vague TODO. ✔
- **Consistency:** `normalizeCode`/`generateCode`/`formatCode`/`isCodeValid`/`claimInviteCode`/`mintCodes`/`listCodes`/`revokeCode`/`isInviteGateEnabled` are defined in Task 2 and used verbatim in Tasks 3–6; the claim predicate (`revoked=false AND usedByUserId IS NULL AND usedAt IS NULL`) is the single `CLAIMABLE` helper used by both `isCodeValid` and `claimInviteCode`; the `inviteCode` body field is consistent across the handler (Task 4) and client (Task 6). ✔
