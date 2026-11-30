# Tier 1 · Plan 6 — Observability (Sentry + request-ID + health) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the server real error tracking (Sentry), end-to-end request correlation (an `X-Request-Id` header threaded into logs), and a generalized `/api/health` endpoint — plus a postmortem template — so production issues are discoverable instead of invisible.

**Architecture:** Sentry is initialized in a side-effecting `server/instrument.ts` imported FIRST in `server/index.ts` (the modern `@sentry/node` requirement), guarded so it is a no-op when `SENTRY_DSN` is unset (e.g. in tests). `Sentry.setupExpressErrorHandler(app)` is registered in `createApp()` after routes and before the existing error middleware, also guarded. A request-ID middleware assigns/echoes `X-Request-Id` and stores it on `res.locals` so the request logger and security logger can correlate. `/api/health` does a DB liveness check.

**Tech Stack:** `@sentry/node` (v8+), Express, Winston, Drizzle, Vitest/supertest.

**Verified context:**
- Entry point `server/index.ts` currently starts with `import "./loadEnv";`. App is built by `createApp()` in `server/app.ts` (middleware → `await registerRoutes(app)` → custom error handler). Tests import `createApp` directly and never import `index.ts`/`instrument.ts`.
- `server/logger.ts` already defines a `requestId?` field on `SecurityLogContext` (line 77) — currently never populated.
- `server/app.ts`: a CSP-nonce middleware sets `res.locals.nonce` (~line 111); the request-logging middleware (~185-209) builds `logLine` and truncates it to 79 chars before `log(logLine)`. `crypto` is already imported in `app.ts`.
- `server/routes.ts`: `/api/health/trivia` is at line 3703; `db` and `sql` are imported (lines 5-6). A sibling `/api/health` goes here.
- Sentry **server** DSN (provided; not secret): `https://<public-key>@o<org-id>.ingest.sentry.io/<project-id>`.

**Scope guard:** Server-side Sentry only (client React + mobile deferred to Tier 2). No business-logic changes. Tests must stay green and Sentry must NOT initialize during tests (no `SENTRY_DSN` in `.env.test`). Keep error-handler ordering intact.

**Honest outcome:** This adds error tracking + request correlation + health. Uptime monitoring and alerting are still deferred, so Observability lands at a solid ~3 on the logging/error-capture axis with alerting/uptime flagged for follow-up.

---

## File Structure

- Create `server/instrument.ts` — env load + guarded `Sentry.init`.
- Modify `server/index.ts` — import `./instrument` first.
- Modify `server/app.ts` — request-ID middleware + guarded `Sentry.setupExpressErrorHandler` + request-id in the log line.
- Modify `server/routes.ts` — add `GET /api/health`.
- Create `scripts/sentry-test.ts` — sends a test event (verification).
- Create `tests/integration/observability.test.ts` — request-id header + `/api/health`.
- Modify `.env` (local) and `.env.example` — `SENTRY_DSN`.
- Create `docs/05_operations/06_postmortem_template.md`.
- Modify `technical-due-diligence-audit_2026-05-30.md` — §9 note.

---

### Task 1: Wire Sentry on the server and verify a live event

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `server/instrument.ts`
- Modify: `server/index.ts`, `server/app.ts`
- Modify: `.env`, `.env.example`
- Create: `scripts/sentry-test.ts`

- [ ] **Step 1: Install the SDK**

Run:
```bash
cd /path/to/GeoWhisper
npm install @sentry/node
```
Expected: `@sentry/node` added to dependencies.

- [ ] **Step 2: Add the DSN to `.env` and document it in `.env.example`**

Append to `.env` (gitignored — local only):
```
SENTRY_DSN=https://<public-key>@o<org-id>.ingest.sentry.io/<project-id>
```
Append to `.env.example` (committed; placeholder + note):
```
# Error tracking (optional). Server Sentry DSN — NOT a secret (safe to embed). Unset = disabled.
SENTRY_DSN=
```

- [ ] **Step 3: Create `server/instrument.ts`**

```ts
// Sentry must be initialized before any other module is imported (it auto-instruments
// Node internals). This file loads .env first, then inits Sentry — and is a no-op if
// SENTRY_DSN is unset (e.g. in tests, which never import this module).
import "./loadEnv";
import * as Sentry from "@sentry/node";

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "development",
    // Error tracking only for now; performance tracing off.
    tracesSampleRate: 0,
  });
}
```

- [ ] **Step 4: Make `server/index.ts` import it first**

Change the top of `server/index.ts` so the FIRST line is:
```ts
// Must be first: initializes Sentry (and loads .env) before any other module.
import "./instrument";
```
Remove the now-redundant `import "./loadEnv";` line (instrument.ts loads env). Leave all other imports/logic unchanged.

- [ ] **Step 5: Register the Sentry Express error handler in `createApp()`**

In `server/app.ts`:
- Add an import near the top: `import * as Sentry from "@sentry/node";`
- In `createApp()`, AFTER `const server = await registerRoutes(app);` and BEFORE the existing `app.use((err, req, res, _next) => { ... })` error middleware, insert:
```ts
  // Forward unhandled errors to Sentry (no-op if Sentry wasn't initialized, e.g. tests).
  if (process.env.SENTRY_DSN) {
    Sentry.setupExpressErrorHandler(app);
  }
```

- [ ] **Step 6: Create the verification script `scripts/sentry-test.ts`**

```ts
// Sends one test event to Sentry, then flushes. Run: npx tsx scripts/sentry-test.ts
import "../server/instrument";
import * as Sentry from "@sentry/node";

if (!process.env.SENTRY_DSN) {
  console.error("SENTRY_DSN not set in .env — cannot send a test event.");
  process.exit(1);
}

const eventId = Sentry.captureException(
  new Error("GeoWhisper Sentry verification test (safe to ignore)"),
);
console.log("Captured test event:", eventId);

await Sentry.flush(5000);
console.log("Flushed to Sentry. Check your dashboard's Issues for the test error.");
process.exit(0);
```

- [ ] **Step 7: Verify type-check, build, and tests still pass (Sentry inert in tests)**

Run:
```bash
npm run check && echo CHECK_OK
npm run build && echo BUILD_OK
npm test 2>&1 | tail -4
```
Expected: `CHECK_OK`, `BUILD_OK`, and 15 passed, 0 skipped (Sentry does not init in tests — no `SENTRY_DSN` in `.env.test`).

- [ ] **Step 8: Send a real test event and confirm in the dashboard**

Run: `npx tsx scripts/sentry-test.ts`
Expected: prints `Captured test event: <id>` and `Flushed to Sentry`. **Then the user must confirm** the event "GeoWhisper Sentry verification test" appears in the Sentry project's Issues (it can take ~30s). If it does NOT appear: check the DSN in `.env` is exact, and that `instrument.ts` ran (the script imports it). Report the outcome.

- [ ] **Step 9: Commit**

```bash
git add package.json package-lock.json server/instrument.ts server/index.ts server/app.ts scripts/sentry-test.ts .env.example
git commit -m "feat(observability): wire @sentry/node server error tracking (env-gated)

Sentry.init in instrument.ts (imported first), guarded Express error handler in
createApp; no-op without SENTRY_DSN so tests are unaffected. scripts/sentry-test.ts
sends a verification event.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
(Do NOT `git add .env` — it is gitignored.)

---

### Task 2: Request-ID correlation (TDD)

**Files:**
- Modify: `server/app.ts`
- Create: `tests/integration/observability.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/integration/observability.test.ts`:
```ts
import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});

describe("request correlation", () => {
  it("returns an X-Request-Id header on responses", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.headers["x-request-id"]).toMatch(/^[a-f0-9]{8,}$/);
  });

  it("echoes a caller-supplied X-Request-Id", async () => {
    const res = await request(app)
      .get("/api/csrf-token")
      .set("X-Request-Id", "abcdef12");
    expect(res.headers["x-request-id"]).toBe("abcdef12");
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run tests/integration/observability.test.ts`
Expected: FAIL — no `x-request-id` header yet.

- [ ] **Step 3: Add the request-ID middleware**

In `server/app.ts`, immediately AFTER the CSP-nonce middleware (the `app.use` block that sets `res.locals.nonce`), add:
```ts
  // Request correlation: assign (or honor a caller-supplied) request id, echo it,
  // and stash it for the loggers.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers["x-request-id"];
    const requestId =
      (typeof incoming === "string" && incoming.trim()) || crypto.randomBytes(4).toString("hex");
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });
```
(`Request`, `Response`, `NextFunction`, and `crypto` are already imported in `app.ts`.)

- [ ] **Step 4: Thread the request-id into the request log line**

In the request-logging middleware, after the existing truncation block (the `if (logLine.length > 80) { logLine = logLine.slice(0, 79) + "…"; }`) and BEFORE `log(logLine);`, append the id so it is never truncated away:
```ts
        logLine += ` [rid=${res.locals.requestId}]`;
```

- [ ] **Step 5: Run the test and the full suite**

Run:
```bash
npx vitest run tests/integration/observability.test.ts
npm test 2>&1 | tail -4
```
Expected: the 2 new tests pass; full suite green (now 17 passed, 0 skipped).

- [ ] **Step 6: Commit**

```bash
git add server/app.ts tests/integration/observability.test.ts
git commit -m "feat(observability): X-Request-Id correlation (header + request log)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Generalized `/api/health` (TDD)

**Files:**
- Modify: `server/routes.ts`
- Modify: `tests/integration/observability.test.ts`

- [ ] **Step 1: Add the failing test**

Append to `tests/integration/observability.test.ts` (inside the file, a new describe block):
```ts
describe("GET /api/health", () => {
  it("reports ok with a live database", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.db).toBe("up");
    expect(typeof res.body.timestamp).toBe("string");
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run tests/integration/observability.test.ts`
Expected: FAIL — `/api/health` returns 404 (route not defined).

- [ ] **Step 3: Add the `/api/health` route**

In `server/routes.ts`, immediately ABOVE the `app.get('/api/health/trivia', ...)` handler (line ~3703), add:
```ts
  // Liveness + DB connectivity health check (unauthenticated).
  app.get('/api/health', async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ status: 'ok', db: 'up', timestamp: new Date().toISOString() });
    } catch (error) {
      res.status(503).json({ status: 'degraded', db: 'down', timestamp: new Date().toISOString() });
    }
  });
```

- [ ] **Step 4: Run the test and the full suite**

Run:
```bash
npx vitest run tests/integration/observability.test.ts
npm test 2>&1 | tail -4
```
Expected: the new test passes; full suite green (18 passed, 0 skipped).

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/observability.test.ts
git commit -m "feat(observability): add GET /api/health (DB liveness check)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Postmortem template + record the outcome

**Files:**
- Create: `docs/05_operations/06_postmortem_template.md`
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Create the postmortem template**

Create `docs/05_operations/06_postmortem_template.md`:
```markdown
# Incident Postmortem — <short title>

> Blameless. Focus on systems and process, not individuals. Fill in within a few days of resolution.

- **Date / duration:** <when it started → resolved, total downtime>
- **Severity:** P1 / P2 / P3 (see `04_incident_response.md`)
- **Author / responders:** <names>
- **Status:** draft / final

## Summary
<2-3 sentences: what broke, who/what was affected, how it was resolved.>

## Impact
<Users affected, features down, data loss (if any), duration.>

## Timeline (local time, include request IDs / Sentry issue links)
- HH:MM — <detection: alert / user report / Sentry issue #...>
- HH:MM — <investigation step>
- HH:MM — <mitigation>
- HH:MM — <resolved / verified>

## Root cause
<The underlying cause — not just the trigger. Link the Sentry issue and any X-Request-Id.>

## Detection
<How was it found? Did monitoring catch it, or a user? How long until detection?>

## What went well / what didn't
- Went well: ...
- Didn't: ...

## Action items
| Action | Owner | Due | Tracking |
|--------|-------|-----|----------|
| ...    | ...   | ... | ...      |
```

- [ ] **Step 2: Append the §9 audit note**

In the "### 9. Observability & Incident Response" section of `technical-due-diligence-audit_2026-05-30.md`, append:
```
> 2026-05-31 (Tier 1 · Plan 6): Added Sentry server error tracking (@sentry/node, env-gated,
> verified with a live test event), X-Request-Id correlation (response header + request log line,
> populating the logger's requestId field), a generalized GET /api/health (DB liveness), and a
> postmortem template. Observability now ~3 on logging/error-capture. STILL DEFERRED: uptime
> monitoring, alerting/on-call, and client(React)/mobile Sentry — the remaining items for a
> confident 3+.
```

- [ ] **Step 3: Commit**

```bash
git add docs/05_operations/06_postmortem_template.md technical-due-diligence-audit_2026-05-30.md
git commit -m "docs: add postmortem template; record Tier 1 observability outcome

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W5** — Sentry (server), request-ID correlation threaded into logs, generalized `/api/health`, and a postmortem template. Client/mobile Sentry, uptime monitoring, and alerting are explicitly deferred (recorded in the §9 note) — consistent with "skip the heavier pieces for Tier 1" and the user opting to wire the server DSN only.
- **Placeholder scan:** All code/templates are complete and literal. The verification in Task 1 Step 8 requires the user to eyeball the Sentry dashboard — that is the genuine end-to-end check, not a placeholder.
- **Consistency:** `instrument.ts` is imported first in `index.ts`; the `SENTRY_DSN` guard appears identically in `instrument.ts`, `app.ts` (error handler), and `scripts/sentry-test.ts`, ensuring Sentry is inert in tests. `res.locals.requestId` is set by the middleware and read by both the response header and the log line. `/api/health` uses the already-imported `db`/`sql`.
- **Scope:** No business-logic changes; tests stay green and Sentry-free. The DSN goes only into gitignored `.env` (with a documented placeholder in `.env.example`).
