# Automatic Sign-up Pauses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server pauses new sign-ups by itself, and emails the operator, when it is slow or when the report queue is overloaded.

**Architecture:** The existing sign-up gate (`Admission`) gains two named holds, `slow` and `review`. A hold makes the gate report `full`, so the existing waiting page and `SIGNUP_BUSY` reply apply unchanged. Two small watchers set and clear the holds: a pure state machine fed by the per-minute capacity numbers, and a once-a-minute query over the moderation queue. A notifier emails each transition through the existing moderation mail.

**Tech Stack:** TypeScript, Express, Drizzle ORM (PostgreSQL), Vitest + supertest, Resend (existing `sendModerationEmail`).

**Spec:** `docs/superpowers/specs/2026-12-22-signup-auto-pause-design.md`

## Global Constraints

- Work in the worktree on branch `feat/signup-auto-pause` (based on public `main`). Never commit to `main`.
- Hold names are exactly `'slow'` and `'review'`.
- Slowness thresholds, verbatim from the spec: a minute is bad when `requests >= 20` and (`p95ms > 1000` or `failed / requests > 0.01`); hold after **2** bad minutes in a row; release after **10** good minutes in a row.
- Review thresholds: hold when any pending report has priority `urgent` and deadline `overdue`, or when `maxPending > 0` and `pending > maxPending`. Default `maxPending` is `50`.
- Settings: `SIGNUP_PAUSE_SLOW` and `SIGNUP_PAUSE_REVIEW` are on unless the value is exactly `off`. `SIGNUP_PAUSE_PENDING_REPORTS` is a whole number ≥ 0, default `50`, anything else keeps the default.
- Emails carry counts only: never report text, usernames, IPs or coordinates. Log lines likewise.
- A failed or missing email never blocks or undoes a hold.
- No client, mobile or admin-panel changes. `API_VERSION` does not change.
- Do not touch `deploy/traffic/pause` handling or `server/incident.ts`.
- End every commit message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## File Structure

| File | Responsibility |
|---|---|
| `server/admission.ts` (modify) | The gate. Adds holds, the `setHold` helper, shared hold types, `pauseEnabled`. |
| `server/holdAlerts.ts` (create) | Turns a hold transition into one email. |
| `server/slowHold.ts` (create) | Pure slowness state machine plus the one function that applies its verdict. |
| `server/reviewHold.ts` (create) | Review-queue load query, the hold rule, the periodic check. |
| `server/capacityMetrics.ts` (modify) | Feeds the slowness watcher each minute. |
| `server/routes.ts` (modify) | Reads the settings, registers the gate, starts both watchers. |
| `tests/unit/admission.test.ts` (modify), `tests/unit/holdAlerts.test.ts`, `tests/unit/slowHold.test.ts`, `tests/unit/reviewHold.test.ts`, `tests/integration/signupAutoPause.test.ts` (create) | Tests. |
| `docs/…`, `CLAUDE.md`, `.env.production.example` (modify) | Documentation. |

## Before Task 1: environment

- [ ] **Step 1: Install and prepare the test database**

The worktree has no `node_modules` and no `.env.test` (both are untracked).

```bash
cp .env.test.example .env.test   # or copy .env.test from another checkout
npm ci
bash scripts/setup-test-db.sh
```

Expected: `npm ci` finishes without errors; the script ends after pushing the schema to `geowhisper_test`.

- [ ] **Step 2: Confirm the starting point is green**

```bash
npx vitest run tests/unit/admission.test.ts tests/integration/launchCapacity.test.ts
```

Expected: all tests pass. If they fail before any change, stop and report.

---

### Task 1: Holds on the sign-up gate

**Files:**
- Modify: `server/admission.ts`
- Modify: `server/routes.ts` (the `admission` setup near line 415, the landing gate near line 468, the sign-up pre-check near line 1642)
- Test: `tests/unit/admission.test.ts`, `tests/integration/signupAutoPause.test.ts` (create)

**Interfaces:**
- Consumes: nothing new.
- Produces, all exported from `server/admission.ts`:
  - `type HoldName = 'slow' | 'review'`
  - `type HoldChange = 'held' | 'released'`
  - `type HoldNotifier = (name: HoldName, change: HoldChange, detail: string) => void`
  - `Admission#hold(name: HoldName): boolean`, `Admission#release(name: HoldName): boolean` (true when the state changed)
  - `Admission#snapshot()` now also returns `holds: HoldName[]`
  - `setHold(admission: Admission, name: HoldName, on: boolean, notify: HoldNotifier, detail: () => string): boolean`
  - `pauseEnabled(raw: string | undefined): boolean`
  - `app.locals.admission` holds the `Admission` instance (set in `registerRoutes`).

- [ ] **Step 1: Write the failing unit tests**

Append inside the existing `describe('signup capacity', …)` block in `tests/unit/admission.test.ts`, and change the import line to the one shown:

```ts
import { describe, expect, it, vi } from 'vitest';
import { Admission, admissionLimit, pauseEnabled, setHold } from '../../server/admission';
```

```ts
  it('reports full while a hold is on, with or without a limit', () => {
    for (const limit of [0, 5]) {
      const gate = new Admission(limit, new Map());
      expect(gate.snapshot()).toMatchObject({ full: false, holds: [] });
      expect(gate.hold('slow')).toBe(true);
      expect(gate.hold('slow')).toBe(false);
      expect(gate.snapshot()).toMatchObject({ full: true, holds: ['slow'] });
      expect(gate.reserve()).toBeNull();
      expect(gate.hold('review')).toBe(true);
      expect(gate.release('slow')).toBe(true);
      expect(gate.release('slow')).toBe(false);
      expect(gate.snapshot()).toMatchObject({ full: true, holds: ['review'] });
      expect(gate.release('review')).toBe(true);
      expect(gate.snapshot()).toMatchObject({ full: false, holds: [] });
      const release = gate.reserve();
      expect(release).not.toBeNull();
      release!();
    }
  });

  it('notifies only on a change and keeps the hold when the notifier throws', () => {
    const gate = new Admission(0, new Map());
    const notify = vi.fn();
    expect(setHold(gate, 'review', true, notify, () => 'why')).toBe(true);
    expect(setHold(gate, 'review', true, notify, () => 'why')).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('review', 'held', 'why');
    expect(setHold(gate, 'review', false, notify, () => 'clear')).toBe(true);
    expect(notify).toHaveBeenLastCalledWith('review', 'released', 'clear');
    const broken = () => { throw new Error('mail down'); };
    expect(setHold(gate, 'slow', true, broken, () => 'x')).toBe(true);
    expect(gate.snapshot().holds).toEqual(['slow']);
  });

  it('treats only the exact word off as disabling a pause', () => {
    expect(pauseEnabled(undefined)).toBe(true);
    expect(pauseEnabled('')).toBe(true);
    expect(pauseEnabled('on')).toBe(true);
    expect(pauseEnabled('false')).toBe(true);
    expect(pauseEnabled(' off ')).toBe(false);
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run tests/unit/admission.test.ts`
Expected: FAIL — `pauseEnabled` / `setHold` are not exported, `gate.hold is not a function`.

- [ ] **Step 3: Implement the holds**

Replace the whole of `server/admission.ts` with:

```ts
// Single-process signup control. Existing sessions, admin access and sign-in
// are never turned away. Keep only recent user IDs, never IPs or tokens.
const ACTIVE_MS = 120_000;

export function admissionLimit(raw = process.env.SIGNUP_ACTIVE_LIMIT): number {
  if (!raw?.trim()) return 0;
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < 1) {
    throw new Error("SIGNUP_ACTIVE_LIMIT must be a positive integer or unset");
  }
  return n;
}

// Automatic pauses (SIGNUP_PAUSE_SLOW, SIGNUP_PAUSE_REVIEW) are on unless the
// setting is exactly "off".
export function pauseEnabled(raw: string | undefined): boolean {
  return raw?.trim() !== "off";
}

// A hold closes signups for a reason other than the active-account limit:
// the server is slow, or reports are not being reviewed in time.
export type HoldName = "slow" | "review";
export type HoldChange = "held" | "released";
export type HoldNotifier = (name: HoldName, change: HoldChange, detail: string) => void;

export class Admission {
  private readonly recent = new Map<string, number>();
  private readonly held = new Set<HoldName>();
  private pending = 0;

  constructor(readonly limit: number, private readonly connected: ReadonlyMap<string, unknown>) {}

  private prune(now: number) {
    // Reinsert on touch so expiration order is also iteration order.
    for (const [id, expires] of this.recent) {
      if (expires > now) break;
      this.recent.delete(id);
    }
  }

  touch(id: string, now = Date.now()) {
    if (!this.limit) return;
    this.prune(now);
    this.recent.delete(id);
    this.recent.set(id, now + ACTIVE_MS);
  }

  // Both return whether the state changed.
  hold(name: HoldName): boolean {
    if (this.held.has(name)) return false;
    this.held.add(name);
    return true;
  }

  release(name: HoldName): boolean {
    return this.held.delete(name);
  }

  snapshot(now = Date.now()) {
    this.prune(now);
    let active = this.connected.size;
    for (const id of this.recent.keys()) {
      if (!this.connected.has(id)) active++;
    }
    return {
      limit: this.limit, connected: this.connected.size, active, pending: this.pending,
      holds: Array.from(this.held),
      full: this.held.size > 0 || (this.limit > 0 && active + this.pending >= this.limit),
    };
  }

  // Reserve synchronously before the first await. Release even on validation
  // errors, and count successful signups immediately, before their first poll.
  reserve(): (() => void) | null {
    if (this.snapshot().full) return null;
    this.pending++;
    let open = true;
    return () => {
      if (open) this.pending--;
      open = false;
    };
  }
}

// Apply a watcher's verdict. The operator is told only when the state
// changed, and a notifier failure never undoes the hold.
export function setHold(
  admission: Admission, name: HoldName, on: boolean, notify: HoldNotifier, detail: () => string,
): boolean {
  const changed = on ? admission.hold(name) : admission.release(name);
  if (!changed) return false;
  console.info(`[capacity] hold ${name} ${on ? "on" : "off"}`);
  try {
    notify(name, on ? "held" : "released", detail());
  } catch {
    console.error("[capacity] Hold alert failed");
  }
  return true;
}
```

- [ ] **Step 4: Run the unit tests to verify they pass**

Run: `npx vitest run tests/unit/admission.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Write the failing integration test**

Create `tests/integration/signupAutoPause.test.ts`:

```ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../server/app';
import type { Admission } from '../../server/admission';
import { cookie, createAuthedUser } from '../helpers/auth';
import { resetDb } from '../helpers/testDb';

beforeEach(async () => { await resetDb(); });
afterEach(() => { vi.unstubAllEnvs(); });

const signup = '/api/users/anonymous';
const person = (username: string) => ({ username, interests: ['Music'], ageAttested: true });

it('closes sign-up and the landing page while a hold is on, with no active-account limit set', async () => {
  vi.stubEnv('SIGNUP_ACTIVE_LIMIT', '');
  vi.stubEnv('INVITE_GATE_ENABLED', 'false');
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const existing = await createAuthedUser();

  gate.hold('slow');
  const refused = await request(app).post(signup).send(person('HeldOut')).expect(503);
  expect(refused.body.code).toBe('SIGNUP_BUSY');
  expect(refused.headers['retry-after']).toBe('60');
  await request(app).get('/').expect(503).expect(/All tables are full/);
  await request(app).get('/api/users/active').set('Cookie', cookie(existing)).expect(200);
  await request(app).get('/api/health').expect(200);

  gate.release('slow');
  await request(app).post(signup).send(person('LetIn')).expect(200);
  const landing = await request(app).get('/');
  expect(landing.status).not.toBe(503);
});
```

- [ ] **Step 6: Run it to verify it fails**

Run: `npx vitest run tests/integration/signupAutoPause.test.ts`
Expected: FAIL — `Cannot read properties of undefined (reading 'hold')` (`app.locals.admission` is not set yet).

- [ ] **Step 7: Wire the gate in `server/routes.ts`**

Change the import of `./admission` (near the top of the file; find it with `grep -n '"./admission"' server/routes.ts`) so it also imports `pauseEnabled`:

```ts
import { Admission, admissionLimit, pauseEnabled } from "./admission";
```

Directly under the line `const admission = new Admission(admissionLimit(), wsConnections);` add:

```ts
  // Automatic pauses close signups through the same gate as the limit, so the
  // gate must exist whenever either of them can act.
  const pauseSlow = pauseEnabled(process.env.SIGNUP_PAUSE_SLOW);
  const pauseReview = pauseEnabled(process.env.SIGNUP_PAUSE_REVIEW);
  const gated = admission.limit > 0 || pauseSlow || pauseReview;
  app.locals.admission = admission;
```

Replace the landing gate block:

```ts
  if (admission.limit) {
    console.log(`Pausing new signups at ${admission.limit} active accounts`);
    app.get(['/', '/index.html'], landingLimiter, (req, res, next) => {
```

with:

```ts
  if (admission.limit) console.log(`Pausing new signups at ${admission.limit} active accounts`);
  if (gated) {
    app.get(['/', '/index.html'], landingLimiter, (req, res, next) => {
```

Replace the sign-up pre-check condition:

```ts
  if (admission.limit) {
    app.post('/api/users/anonymous', (_req, res, next) => {
```

with:

```ts
  if (gated) {
    app.post('/api/users/anonymous', (_req, res, next) => {
```

`pauseSlow` and `pauseReview` are used again in Tasks 3 and 4.

- [ ] **Step 8: Run the tests to verify they pass**

Run: `npx vitest run tests/unit/admission.test.ts tests/integration/signupAutoPause.test.ts tests/integration/launchCapacity.test.ts && npm run check`
Expected: all PASS; `tsc` prints nothing.

- [ ] **Step 9: Commit**

```bash
git add server/admission.ts server/routes.ts tests/unit/admission.test.ts tests/integration/signupAutoPause.test.ts
git commit -m "feat(server): named holds on the sign-up gate

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Hold alert email

**Files:**
- Create: `server/holdAlerts.ts`
- Test: `tests/unit/holdAlerts.test.ts`

**Interfaces:**
- Consumes: `HoldName`, `HoldChange`, `HoldNotifier` from `server/admission.ts`; `moderationMailStatus()` and `sendModerationEmail(subject: string, summary: string): Promise<void>` from `server/emailService.ts`.
- Produces:
  - `holdSubject(name: HoldName, change: HoldChange): string`
  - `holdNotifier(deliver?: (subject: string, body: string) => Promise<void>, enabled?: () => boolean): HoldNotifier` — defaults send through the moderation mail. The returned function never throws and never rejects.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/holdAlerts.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdNotifier, holdSubject } from '../../server/holdAlerts';

afterEach(() => { vi.restoreAllMocks(); });

describe('hold alerts', () => {
  it('names each event', () => {
    expect(holdSubject('slow', 'held')).toBe('Sign-ups paused: server slow');
    expect(holdSubject('slow', 'released')).toBe('Sign-ups reopened: server recovered');
    expect(holdSubject('review', 'held')).toBe('Sign-ups paused: reports waiting');
    expect(holdSubject('review', 'released')).toBe('Sign-ups reopened: review queue clear');
  });

  it('sends one message per event with the given detail', () => {
    const deliver = vi.fn(async () => {});
    holdNotifier(deliver, () => true)('review', 'held', '3 reports are waiting.');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith('Sign-ups paused: reports waiting', '3 reports are waiting.');
  });

  it('sends nothing when mail is not configured', () => {
    const deliver = vi.fn(async () => {});
    holdNotifier(deliver, () => false)('slow', 'held', 'x');
    expect(deliver).not.toHaveBeenCalled();
  });

  it('swallows a failed send and logs without the message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deliver = vi.fn(async () => { throw new Error('provider said no to staff@example.com'); });
    expect(() => holdNotifier(deliver, () => true)('slow', 'held', 'x')).not.toThrow();
    await new Promise(resolve => setImmediate(resolve));
    expect(error).toHaveBeenCalledWith('[capacity] Hold alert failed');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/unit/holdAlerts.test.ts`
Expected: FAIL — cannot find module `../../server/holdAlerts`.

- [ ] **Step 3: Implement**

Create `server/holdAlerts.ts`:

```ts
import type { HoldChange, HoldName, HoldNotifier } from "./admission";
import { moderationMailStatus, sendModerationEmail } from "./emailService";

const subjects: Record<HoldName, Record<HoldChange, string>> = {
  slow: { held: "Sign-ups paused: server slow", released: "Sign-ups reopened: server recovered" },
  review: { held: "Sign-ups paused: reports waiting", released: "Sign-ups reopened: review queue clear" },
};

export function holdSubject(name: HoldName, change: HoldChange): string {
  return subjects[name][change];
}

type Mailer = (subject: string, body: string) => Promise<void>;

// One message when a hold starts and one when it ends, to the moderation
// inbox. Counts only. The hold never waits for, or depends on, the send.
export function holdNotifier(
  deliver: Mailer = sendModerationEmail,
  enabled: () => boolean = () => moderationMailStatus().enabled,
): HoldNotifier {
  return (name, change, detail) => {
    if (!enabled()) return;
    deliver(holdSubject(name, change), detail)
      .catch(() => console.error("[capacity] Hold alert failed"));
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run tests/unit/holdAlerts.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/holdAlerts.ts tests/unit/holdAlerts.test.ts
git commit -m "feat(server): email the operator when a sign-up hold starts or ends

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: Slowness watcher

**Files:**
- Create: `server/slowHold.ts`
- Modify: `server/capacityMetrics.ts`
- Modify: `server/routes.ts` (the `monitorCapacity(...)` call near line 467)
- Test: `tests/unit/slowHold.test.ts`

**Interfaces:**
- Consumes: `Admission`, `setHold`, `HoldChange`, `HoldNotifier` from `server/admission.ts`; `holdNotifier()` from `server/holdAlerts.ts`; `pauseSlow` (a `boolean` local in `registerRoutes`, from Task 1).
- Produces, from `server/slowHold.ts`:
  - `interface MinuteSample { requests: number; failed: number; p95ms: number | null }`
  - `badMinute(sample: MinuteSample): boolean`
  - `class SlowWatch { minute(sample: MinuteSample): HoldChange | null }`
  - `slowDetail(change: HoldChange, sample: MinuteSample): string`
  - `applySlowMinute(watch: SlowWatch, admission: Admission, sample: MinuteSample, notify: HoldNotifier): void`
- Changes `monitorCapacity(app, server, admission)` to `monitorCapacity(app, server, admission, slow?: { watch: SlowWatch; notify: HoldNotifier })`.

- [ ] **Step 1: Write the failing tests**

Create `tests/unit/slowHold.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { Admission } from '../../server/admission';
import { applySlowMinute, badMinute, slowDetail, SlowWatch, type MinuteSample } from '../../server/slowHold';

const good: MinuteSample = { requests: 500, failed: 0, p95ms: 40 };
const slow: MinuteSample = { requests: 500, failed: 0, p95ms: 1001 };
const failing: MinuteSample = { requests: 500, failed: 6, p95ms: 40 };
const quiet: MinuteSample = { requests: 19, failed: 19, p95ms: 9000 };
const idle: MinuteSample = { requests: 0, failed: 0, p95ms: null };

describe('slowness watcher', () => {
  it('judges one minute', () => {
    expect(badMinute(good)).toBe(false);
    expect(badMinute(slow)).toBe(true);
    expect(badMinute({ requests: 500, failed: 0, p95ms: 1000 })).toBe(false);
    expect(badMinute(failing)).toBe(true);
    expect(badMinute({ requests: 500, failed: 5, p95ms: 40 })).toBe(false);
    expect(badMinute(quiet)).toBe(false);
    expect(badMinute(idle)).toBe(false);
  });

  it('holds on the second bad minute in a row, not the first', () => {
    const watch = new SlowWatch();
    expect(watch.minute(slow)).toBeNull();
    expect(watch.minute(good)).toBeNull();
    expect(watch.minute(failing)).toBeNull();
    expect(watch.minute(quiet)).toBeNull();
    expect(watch.minute(slow)).toBeNull();
    expect(watch.minute(failing)).toBe('held');
    expect(watch.minute(slow)).toBeNull();
  });

  it('releases on the tenth good minute in a row and restarts the count on a bad one', () => {
    const watch = new SlowWatch();
    watch.minute(slow);
    expect(watch.minute(slow)).toBe('held');
    for (let i = 0; i < 9; i++) expect(watch.minute(good)).toBeNull();
    expect(watch.minute(slow)).toBeNull();
    for (let i = 0; i < 9; i++) expect(watch.minute(i % 2 ? idle : good)).toBeNull();
    expect(watch.minute(quiet)).toBe('released');
    expect(watch.minute(slow)).toBeNull();
    expect(watch.minute(slow)).toBe('held');
  });

  it('applies the verdict to the gate and tells the operator once per change', () => {
    const gate = new Admission(0, new Map());
    const watch = new SlowWatch();
    const notify = vi.fn();
    applySlowMinute(watch, gate, slow, notify);
    expect(gate.snapshot().holds).toEqual([]);
    applySlowMinute(watch, gate, failing, notify);
    expect(gate.snapshot().holds).toEqual(['slow']);
    applySlowMinute(watch, gate, slow, notify);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('slow', 'held', slowDetail('held', failing));
    for (let i = 0; i < 10; i++) applySlowMinute(watch, gate, good, notify);
    expect(gate.snapshot().holds).toEqual([]);
    expect(notify).toHaveBeenLastCalledWith('slow', 'released', slowDetail('released', good));
  });

  it('describes the minute with numbers only', () => {
    expect(slowDetail('held', failing)).toBe(
      'In the last minute, 95% of 500 requests finished within 40 ms and 1.2% failed. ' +
      'New sign-ups are paused and reopen after ten stable minutes. Signed-in users are not affected.');
    expect(slowDetail('released', good)).toBe(
      'The server has been stable for ten minutes. New sign-ups are open again.');
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run tests/unit/slowHold.test.ts`
Expected: FAIL — cannot find module `../../server/slowHold`.

- [ ] **Step 3: Implement the watcher**

Create `server/slowHold.ts`:

```ts
import { setHold, type Admission, type HoldChange, type HoldNotifier } from "./admission";

// Pause signups while the server is slow or failing. Pure: fed one sample a
// minute by capacityMetrics, no clock and no I/O of its own.
const SLOW_P95_MS = 1000;
const FAILED_SHARE = 0.01;
const MIN_REQUESTS = 20;
const TRIP_MINUTES = 2;
const CLEAR_MINUTES = 10;

export interface MinuteSample { requests: number; failed: number; p95ms: number | null }

// A quiet minute is never bad: one failed request out of three proves nothing.
export function badMinute({ requests, failed, p95ms }: MinuteSample): boolean {
  if (requests < MIN_REQUESTS) return false;
  return (p95ms ?? 0) > SLOW_P95_MS || failed / requests > FAILED_SHARE;
}

export class SlowWatch {
  private held = false;
  // Bad minutes in a row while open, good minutes in a row while held.
  private run = 0;

  minute(sample: MinuteSample): HoldChange | null {
    if (badMinute(sample) === this.held) {
      this.run = 0;
      return null;
    }
    this.run++;
    if (this.run < (this.held ? CLEAR_MINUTES : TRIP_MINUTES)) return null;
    this.held = !this.held;
    this.run = 0;
    return this.held ? "held" : "released";
  }
}

export function slowDetail(change: HoldChange, { requests, failed, p95ms }: MinuteSample): string {
  if (change === "released") {
    return "The server has been stable for ten minutes. New sign-ups are open again.";
  }
  const share = requests ? (failed / requests * 100).toFixed(1) : "0.0";
  return `In the last minute, 95% of ${requests} requests finished within ${p95ms ?? 0} ms and ${share}% failed. ` +
    "New sign-ups are paused and reopen after ten stable minutes. Signed-in users are not affected.";
}

export function applySlowMinute(
  watch: SlowWatch, admission: Admission, sample: MinuteSample, notify: HoldNotifier,
): void {
  const change = watch.minute(sample);
  if (change) setHold(admission, "slow", change === "held", notify, () => slowDetail(change, sample));
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/unit/slowHold.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Feed the watcher from the capacity monitor**

In `server/capacityMetrics.ts`, replace the imports and the function signature:

```ts
import type { Express } from 'express';
import { createHistogram, monitorEventLoopDelay } from 'node:perf_hooks';
import type { Server } from 'node:http';
import { pool } from './db';
import type { Admission, HoldNotifier } from './admission';
import { applySlowMinute, type SlowWatch } from './slowHold';

// Per-minute aggregate metrics. Do not collect URLs, query strings, user
// identifiers or bodies. Emit nothing on an idle instance.
export function monitorCapacity(
  app: Express, server: Server, admission: Admission,
  slow?: { watch: SlowWatch; notify: HoldNotifier },
) {
```

and replace the body of the `setInterval` callback (from `const report = setInterval(() => {` to its closing `}, 60_000);`) with:

```ts
  const report = setInterval(() => {
    const requests = latency.count;
    const apiP95ms = requests ? latency.percentile(95) : null;
    // Judge the minute before logging, so the line shows the hold it caused.
    // Deliberate signup refusals are in none of these numbers, so a pause
    // cannot keep itself alive.
    if (slow) applySlowMinute(slow.watch, admission, { requests, failed, p95ms: apiP95ms }, slow.notify);
    if (requests || busy) {
      console.info('[capacity]', JSON.stringify({
        ...admission.snapshot(), requests, failed, limited, busy, apiP95ms,
        loopP95ms: Math.round(loop.percentile(95) / 1e6), peakWaiters,
      }));
    }
    failed = limited = busy = peakWaiters = 0;
    latency.reset();
    loop.reset();
  }, 60_000);
```

- [ ] **Step 6: Start it from `server/routes.ts`**

Add to the imports at the top of `server/routes.ts`:

```ts
import { holdNotifier } from "./holdAlerts";
import { SlowWatch } from "./slowHold";
```

Directly under the line `app.locals.admission = admission;` (added in Task 1) add:

```ts
  const notifyHold = holdNotifier();
```

Replace:

```ts
  if (process.env.NODE_ENV === 'production') monitorCapacity(app, httpServer, admission);
```

with:

```ts
  if (process.env.NODE_ENV === 'production') {
    monitorCapacity(app, httpServer, admission,
      pauseSlow ? { watch: new SlowWatch(), notify: notifyHold } : undefined);
  }
```

- [ ] **Step 7: Verify**

Run: `npm run check && npx vitest run tests/unit/slowHold.test.ts tests/integration/launchCapacity.test.ts tests/integration/signupAutoPause.test.ts`
Expected: `tsc` prints nothing; all tests PASS. (`launchCapacity.test.ts` includes a production-mode app start, which exercises the new `monitorCapacity` call.)

- [ ] **Step 8: Commit**

```bash
git add server/slowHold.ts server/capacityMetrics.ts server/routes.ts tests/unit/slowHold.test.ts
git commit -m "feat(server): pause sign-ups while the server is slow

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: Review watcher

**Files:**
- Create: `server/reviewHold.ts`
- Modify: `server/routes.ts` (under the `monitorCapacity` block from Task 3)
- Test: `tests/unit/reviewHold.test.ts`, `tests/integration/signupAutoPause.test.ts`

**Interfaces:**
- Consumes: `Admission`, `setHold`, `HoldChange`, `HoldNotifier` from `server/admission.ts`; `pendingCases` (a Drizzle `sql` fragment defining a `pending` CTE with columns `priority` and `deadline`) from `server/moderationQueue.ts`; `db` from `server/db.ts`; `notifyHold` and `pauseReview` locals in `registerRoutes` (Tasks 1 and 3).
- Produces, from `server/reviewHold.ts`:
  - `type ReviewLoad = { pending: number; overdueUrgent: number }`
  - `pendingReportLimit(raw?: string): number`
  - `reviewLoad(): Promise<ReviewLoad>`
  - `shouldHold(load: ReviewLoad, maxPending: number): boolean`
  - `reviewDetail(change: HoldChange, load: ReviewLoad): string`
  - `checkReviewHold(admission: Admission, notify: HoldNotifier, maxPending: number, load?: () => Promise<ReviewLoad>): Promise<void>`
  - `startReviewHold(admission: Admission, notify: HoldNotifier, maxPending?: number): () => void` (returns a stop function)

- [ ] **Step 1: Write the failing unit tests**

Create `tests/unit/reviewHold.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { pendingReportLimit, reviewDetail, shouldHold } from '../../server/reviewHold';

describe('review hold rule', () => {
  it('holds for any overdue urgent report', () => {
    expect(shouldHold({ pending: 1, overdueUrgent: 1 }, 50)).toBe(true);
    expect(shouldHold({ pending: 1, overdueUrgent: 1 }, 0)).toBe(true);
    expect(shouldHold({ pending: 1, overdueUrgent: 0 }, 50)).toBe(false);
  });

  it('holds above the backlog limit, and never when the limit is 0', () => {
    expect(shouldHold({ pending: 50, overdueUrgent: 0 }, 50)).toBe(false);
    expect(shouldHold({ pending: 51, overdueUrgent: 0 }, 50)).toBe(true);
    expect(shouldHold({ pending: 5000, overdueUrgent: 0 }, 0)).toBe(false);
  });

  it('reads the backlog limit, keeping 50 for anything that is not a whole number', () => {
    expect(pendingReportLimit(undefined)).toBe(50);
    expect(pendingReportLimit('')).toBe(50);
    expect(pendingReportLimit(' 120 ')).toBe(120);
    expect(pendingReportLimit('0')).toBe(0);
    for (const value of ['-1', '2.5', '1e3', 'many']) expect(pendingReportLimit(value)).toBe(50);
  });

  it('describes the queue with counts only', () => {
    expect(reviewDetail('held', { pending: 7, overdueUrgent: 2 })).toBe(
      'Reports waiting for review: 7. Urgent reports past their 24-hour deadline: 2. ' +
      'New sign-ups are paused and reopen when these are reviewed. Signed-in users are not affected.');
    expect(reviewDetail('released', { pending: 3, overdueUrgent: 0 })).toBe(
      'Reports waiting for review: 3. No urgent report is overdue. New sign-ups are open again.');
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run tests/unit/reviewHold.test.ts`
Expected: FAIL — cannot find module `../../server/reviewHold`.

- [ ] **Step 3: Implement**

Create `server/reviewHold.ts`:

```ts
import { sql } from "drizzle-orm";
import { db } from "./db";
import { pendingCases } from "./moderationQueue";
import { setHold, type Admission, type HoldChange, type HoldNotifier } from "./admission";

// Pause signups while reports are not being reviewed in time: admitting more
// people into a service nobody is moderating makes the backlog worse.
// A type alias, not an interface: db.execute needs an indexable row type.
export type ReviewLoad = { pending: number; overdueUrgent: number };

const DEFAULT_MAX_PENDING = 50;

// 0 turns the backlog rule off; the overdue-urgent rule always applies.
export function pendingReportLimit(raw = process.env.SIGNUP_PAUSE_PENDING_REPORTS): number {
  const text = raw?.trim();
  if (!text || !/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) return DEFAULT_MAX_PENDING;
  return Number(text);
}

export async function reviewLoad(): Promise<ReviewLoad> {
  const { rows } = await db.execute<ReviewLoad>(sql`${pendingCases}
    SELECT count(*)::int AS pending,
      count(*) FILTER (WHERE priority = 'urgent' AND deadline = 'overdue')::int AS "overdueUrgent"
    FROM pending`);
  return rows[0];
}

export function shouldHold({ pending, overdueUrgent }: ReviewLoad, maxPending: number): boolean {
  return overdueUrgent > 0 || (maxPending > 0 && pending > maxPending);
}

export function reviewDetail(change: HoldChange, { pending, overdueUrgent }: ReviewLoad): string {
  if (change === "released") {
    return `Reports waiting for review: ${pending}. No urgent report is overdue. New sign-ups are open again.`;
  }
  return `Reports waiting for review: ${pending}. Urgent reports past their 24-hour deadline: ${overdueUrgent}. ` +
    "New sign-ups are paused and reopen when these are reviewed. Signed-in users are not affected.";
}

// A failed query changes nothing: neither open a paused service nor pause an
// open one because the database hiccuped.
export async function checkReviewHold(
  admission: Admission, notify: HoldNotifier, maxPending: number,
  load: () => Promise<ReviewLoad> = reviewLoad,
): Promise<void> {
  let current: ReviewLoad;
  try {
    current = await load();
  } catch {
    console.error("[capacity] Review check failed, keeping the current state");
    return;
  }
  const on = shouldHold(current, maxPending);
  setHold(admission, "review", on, notify, () => reviewDetail(on ? "held" : "released", current));
}

export function startReviewHold(
  admission: Admission, notify: HoldNotifier, maxPending = pendingReportLimit(),
): () => void {
  const check = () => { void checkReviewHold(admission, notify, maxPending); };
  check();
  const timer = setInterval(check, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
```

- [ ] **Step 4: Run the unit tests to verify they pass**

Run: `npx vitest run tests/unit/reviewHold.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Write the failing integration test**

In `tests/integration/signupAutoPause.test.ts`, replace the import block at the top with:

```ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { userReports } from '@shared/schema';
import { createApp } from '../../server/app';
import type { Admission } from '../../server/admission';
import { checkReviewHold, reviewLoad } from '../../server/reviewHold';
import { storage } from '../../server/storage';
import { cookie, createAuthedUser } from '../helpers/auth';
import { db, resetDb } from '../helpers/testDb';
```

and append this test at the end of the file:

```ts
it('pauses sign-up while an urgent report is overdue and reopens once it is reviewed', async () => {
  vi.stubEnv('SIGNUP_ACTIVE_LIMIT', '');
  vi.stubEnv('INVITE_GATE_ENABLED', 'false');
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const notify = vi.fn();
  const reporter = await createAuthedUser();
  const target = await createAuthedUser();
  await storage.reportUserDetailed(reporter.id, target.id, ['Doxxing'], 'private text');

  // A fresh urgent report is not a reason to pause.
  expect(await reviewLoad()).toEqual({ pending: 1, overdueUrgent: 0 });
  await checkReviewHold(gate, notify, 50);
  expect(gate.snapshot().holds).toEqual([]);

  // The backlog rule alone, and its off switch.
  await checkReviewHold(gate, notify, 0);
  expect(gate.snapshot().holds).toEqual([]);

  // 25 hours later nobody has reviewed it.
  await db.update(userReports).set({ reportTimestamp: new Date(Date.now() - 25 * 3600_000) });
  expect(await reviewLoad()).toEqual({ pending: 1, overdueUrgent: 1 });
  await checkReviewHold(gate, notify, 50);
  await checkReviewHold(gate, notify, 50);
  expect(gate.snapshot().holds).toEqual(['review']);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0].slice(0, 2)).toEqual(['review', 'held']);
  expect(notify.mock.calls[0][2]).not.toContain('private text');

  const refused = await request(app).post(signup).send(person('TooSoon')).expect(503);
  expect(refused.body.code).toBe('SIGNUP_BUSY');
  await request(app).get('/').expect(503).expect(/All tables are full/);
  await request(app).get('/api/users/active').set('Cookie', cookie(reporter)).expect(200);

  // A failed check keeps the pause.
  await checkReviewHold(gate, notify, 50, async () => { throw new Error('database away'); });
  expect(gate.snapshot().holds).toEqual(['review']);

  // Reviewed: the next check reopens.
  await db.update(userReports).set({ status: 'reviewed' });
  await checkReviewHold(gate, notify, 50);
  expect(gate.snapshot().holds).toEqual([]);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[1].slice(0, 2)).toEqual(['review', 'released']);
  await request(app).post(signup).send(person('Welcome')).expect(200);
});

it('pauses on a backlog and still holds when the notifier throws', async () => {
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const reporter = await createAuthedUser();
  const first = await createAuthedUser();
  const second = await createAuthedUser();
  await storage.reportUserDetailed(reporter.id, first.id, ['Spam'], null);
  await storage.reportUserDetailed(reporter.id, second.id, ['Spam'], null);
  expect(await reviewLoad()).toEqual({ pending: 2, overdueUrgent: 0 });
  await checkReviewHold(gate, () => { throw new Error('mail down'); }, 1);
  expect(gate.snapshot().holds).toEqual(['review']);
  await checkReviewHold(gate, () => {}, 2);
  expect(gate.snapshot().holds).toEqual([]);
});
```

- [ ] **Step 6: Run it**

Run: `npx vitest run tests/integration/signupAutoPause.test.ts`
Expected: PASS (3 tests) — `checkReviewHold` was implemented in Step 3, so these pass once the file compiles. If the `Doxxing` report is not counted as `urgent`, or `Spam` is rejected as a reason, check `urgentReasons` in `server/moderationQueue.ts` and the allowed reasons in `shared/schema.ts`, and use a listed reason; do not change the query.

- [ ] **Step 7: Start the watcher from `server/routes.ts`**

Add to the imports at the top:

```ts
import { startReviewHold } from "./reviewHold";
```

Directly under the `monitorCapacity` block from Task 3 add:

```ts
  // Tests drive checkReviewHold themselves; a background timer there would
  // race the TRUNCATE between tests.
  if (pauseReview && process.env.NODE_ENV !== 'test') {
    httpServer.once('close', startReviewHold(admission, notifyHold));
  }
```

- [ ] **Step 8: Verify**

Run: `npm run check && npx vitest run tests/unit/reviewHold.test.ts tests/integration/signupAutoPause.test.ts tests/integration/launchCapacity.test.ts`
Expected: `tsc` prints nothing; all PASS.

- [ ] **Step 9: Commit**

```bash
git add server/reviewHold.ts server/routes.ts tests/unit/reviewHold.test.ts tests/integration/signupAutoPause.test.ts
git commit -m "feat(server): pause sign-ups while reports are overdue or piling up

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: Documentation and full verification

**Files:**
- Modify: `docs/05_operations/08_launch_capacity.md`
- Modify: `docs/07_business_process/01_moderation_workflow.md`
- Modify: `docs/01_development/02_repo_structure.md`
- Modify: `CLAUDE.md`
- Modify: `.env.production.example`

**Interfaces:**
- Consumes: the behaviour built in Tasks 1–4. Produces: nothing for other tasks.

- [ ] **Step 1: Launch capacity doc**

In `docs/05_operations/08_launch_capacity.md`, insert this section immediately before the line `## Manual city limits`:

```markdown
## Automatic pauses

The app also closes new signups by itself in two situations. Both use the same gate as the limit above, so visitors see the same waiting page and `SIGNUP_BUSY` reply, and signed-in users are not affected. They work with or without `SIGNUP_ACTIVE_LIMIT`.

| Pause | Starts | Ends |
| --- | --- | --- |
| `slow` | Two minutes in a row with API p95 above 1,000 ms or more than 1% of replies failing (5xx). A minute with fewer than 20 requests never counts as bad. | Ten minutes in a row that are not bad. |
| `review` | Any urgent report is past its 24-hour deadline, or more than `SIGNUP_PAUSE_PENDING_REPORTS` reports (default 50) are pending. Checked every minute. | Neither is true any more. |

With moderation mail configured (`MODERATION_ALERT_EMAIL`, `RESEND_API_KEY`, `FROM_EMAIL`), the operator gets one message when a pause starts and one when it ends, with counts only. Without mail the pauses still apply. `GET /api/admin/capacity` and the `[capacity]` log line list the active ones under `holds`, and each change logs `[capacity] hold <name> on|off`.

To overrule a pause, set `SIGNUP_PAUSE_SLOW=off` or `SIGNUP_PAUSE_REVIEW=off` in the app environment and recreate the app. Set `SIGNUP_PAUSE_PENDING_REPORTS=0` to keep only the overdue-urgent rule. Reviewing the overdue reports is the intended way to end a `review` pause.

Limits: the pauses live in one process's memory. A restart clears `slow`; `review` returns within a minute, with a second email. A process too overloaded to run its timer cannot pause itself, so keep the external uptime probe. The slowness watcher runs only in production. These pauses never create or remove the Caddy marker and never change the admin panel's timed registration pause.
```

In the same file, in the section `## Monitor and respond`, replace the sentence `The logs alone do not send alerts.` with:

```markdown
The logs alone do not send alerts. The [automatic pauses](#automatic-pauses) email the operator when the first two triggers below last two minutes.
```

- [ ] **Step 2: Moderation workflow doc**

In `docs/07_business_process/01_moderation_workflow.md`, insert this subsection immediately before the `---` line that precedes `## 3. Post Report Lifecycle`:

```markdown
### 2.6 Sign-up pause while reports wait

New sign-ups close automatically while any urgent report is past its 24-hour deadline, or while more than 50 reports are pending (`SIGNUP_PAUSE_PENDING_REPORTS`). Existing users are not affected. The moderation inbox receives one message when the pause starts and one when it ends. Reviewing the overdue reports reopens sign-ups within a minute. See [Automatic pauses](../05_operations/08_launch_capacity.md#automatic-pauses) for the settings.

```

- [ ] **Step 3: Repo structure doc**

In `docs/01_development/02_repo_structure.md`, insert these lines immediately before the line that starts `├── joinPolicy.ts`:

```
├── admission.ts          # Sign-up gate: active-account limit plus named holds (slow, review); setHold, pauseEnabled
├── capacityMetrics.ts    # Per-minute [capacity] log line; feeds the slowness watcher (production only)
├── holdAlerts.ts         # One email when an automatic sign-up pause starts or ends
├── slowHold.ts           # Slowness watcher: pure state machine (2 bad minutes hold, 10 good release)
├── reviewHold.ts         # Review watcher: pending/overdue-urgent counts, hold rule, once-a-minute check
```

- [ ] **Step 4: `CLAUDE.md`**

In `CLAUDE.md`, under `## Environment Variables`, insert this bullet immediately after the bullet that starts ``- `SIGNUP_LIMIT_PER_HOUR` ``:

```markdown
- `SIGNUP_PAUSE_SLOW` / `SIGNUP_PAUSE_REVIEW` / `SIGNUP_PAUSE_PENDING_REPORTS` - automatic sign-up pauses, both **on by default** (exactly `off` disables one). `slow`: two minutes in a row with API p95 over 1 s or over 1% 5xx closes sign-ups until ten good minutes pass (`server/slowHold.ts`, production only). `review`: any urgent report past its 24-hour deadline, or more than `SIGNUP_PAUSE_PENDING_REPORTS` pending reports (default `50`; `0` turns the backlog rule off), closes them until reviewed (`server/reviewHold.ts`, checked every minute). Both are named holds on the sign-up gate (`server/admission.ts`), so the waiting page and `SIGNUP_BUSY` apply even with no `SIGNUP_ACTIVE_LIMIT`; the moderation inbox gets one email per start and end (`server/holdAlerts.ts`). In memory, one process; read once at startup. Tests reach the gate through `app.locals.admission`. See `docs/05_operations/08_launch_capacity.md`.
```

- [ ] **Step 5: `.env.production.example`**

In `.env.production.example`, insert this block immediately after the line `SIGNUP_ACTIVE_LIMIT=250` and its following blank line:

```
# Automatic sign-up pauses, both on by default. "slow": two minutes of p95
# over 1 s or over 1% errors. "review": an urgent report past its 24-hour
# deadline, or more pending reports than the number below (0 = no backlog rule).
# Set to exactly "off" to overrule one. See docs/05_operations/08_launch_capacity.md.
# SIGNUP_PAUSE_SLOW=off
# SIGNUP_PAUSE_REVIEW=off
# SIGNUP_PAUSE_PENDING_REPORTS=50

```

- [ ] **Step 6: Full verification**

```bash
npm run check
npm run lint
npm test
```

Expected: `tsc` prints nothing; ESLint reports 0 errors (warnings allowed); every Vitest file passes. "DuelBot turn failed: Duel not found" in the output is expected noise. If an unrelated test fails, re-run that file alone once; if it fails again, stop and report it with the output.

- [ ] **Step 7: Check the docs render and link**

```bash
grep -n "automatic-pauses" docs/05_operations/08_launch_capacity.md docs/07_business_process/01_moderation_workflow.md
grep -n "^## Automatic pauses" docs/05_operations/08_launch_capacity.md
```

Expected: the heading exists once, and both links point at `#automatic-pauses`.

- [ ] **Step 8: Commit**

```bash
git add docs/05_operations/08_launch_capacity.md docs/07_business_process/01_moderation_workflow.md docs/01_development/02_repo_structure.md CLAUDE.md .env.production.example
git commit -m "docs: automatic sign-up pauses

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## After the last task

Do not push, open a pull request or deploy without the founder's go-ahead. Report: the commits made, and the exact output summary of `npm run check`, `npm run lint` and `npm test`.
