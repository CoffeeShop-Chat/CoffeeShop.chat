# Tier 1 · Plan 2 — Test Harness + Auth/Session/CSRF/Authz Test Slice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up a Vitest + supertest integration-test harness against a real local Postgres, refactor the server entry point so the Express app is importable without starting the listener/bots/timers, and write the security-critical test slice (anonymous session create/validate/expire, auth 401s, CSRF 403/200), plus a staged (skipped) IDOR test that Plan 3 will turn green.

**Architecture:** Extract a `createApp()` factory into `server/app.ts` containing all current middleware + `registerRoutes()` + the error handler. `server/index.ts` becomes a thin bootstrap that calls `createApp()` then does Vite/static + `listen` + bots + intervals + signal handlers. Tests import `createApp()`, wrap the returned `app` with supertest (supertest spins its own ephemeral socket per request, so we never call `listen`). Integration tests run against a dedicated `geowhisper_test` database selected via `.env.test`; a guarded `resetDb()` truncates all tables between tests.

**Tech Stack:** Vitest (ESM), supertest, vite-tsconfig-paths (to resolve `@shared`/`@` aliases in tests), local PostgreSQL on port 5433, Drizzle.

**Key facts (verified against the codebase):**
- Entry point: `server/index.ts`. App + middleware = current lines **22–223**; `await registerRoutes(app)` = line **227**; error-handler middleware = lines **229–253**; Vite/static = **258–362**; `listen` = **368–385**; bots = **389–403**; stale-session interval = **406–428**; signal/process handlers = **432–460**; all wrapped in one top-level `try { … } catch` (226–465).
- `registerRoutes(app)` (`server/routes.ts:135`) returns an `http.Server` and attaches a WebSocketServer on `/ws`; it does **not** call `listen`, so it is inert in tests.
- `runtimeOrigins` is **exported** from `server/index.ts:57` — importers must be updated when it moves.
- DB connection (`server/db.ts`) is built from `process.env.DATABASE_URL` at import; local URLs use the `pg` driver. Local `.env`: `DATABASE_URL=postgresql://<user>@localhost:5433/geowhisper`, `PORT=5001`.
- Project is ESM (`"type": "module"`).
- Auth endpoints (paths + shapes): `POST /api/users/anonymous` → `{ user, sessionToken }` + sets httpOnly `sessionToken` cookie (`routes.ts:1303`); `GET /api/csrf-token` (auth-required) → `{ csrfToken }` (`routes.ts:1241`); `POST /api/users/location` is auth + `csrfProtection` (`routes.ts:1666`); `authenticateSession` reads `req.cookies.sessionToken` (fallback `Authorization: Bearer`) and returns 401 `{ message: 'No session token provided' }` before any DB call when the token is absent (`routes.ts:1173-1183`).
- CSRF middleware reads the `X-CSRF-Token` header and 403s if missing/invalid (`server/security.ts:148-176`).
- `GET /api/users/:id` (`routes.ts:2603`) performs **no** authorization check (the IDOR).
- Confirmed export `sanitizeText(text: string, maxLength = 1000)` in `server/security.ts` strips `<` and `>`, truncates to `maxLength`, trims.

**Scope guard:** This plan adds tests + the enabling refactor only. It does **not** fix the IDOR, harden `sanitizeText`, or touch auth logic — those are Plan 3. No test breadth beyond the auth/session/CSRF/authz slice (messaging/ban/rate-limit/E2E are Tier 2).

---

## File Structure

- Create `server/app.ts` — exports `async function createApp(): Promise<{ app: Express; server: Server }>` and `runtimeOrigins`.
- Modify `server/index.ts` — thin bootstrap importing `createApp`.
- Create `vitest.config.ts` — ESM config, loads `.env.test`, tsconfig path resolution.
- Create `.env.test.example` — template for the test DB URL.
- Modify `.gitignore` — ignore `.env.test`.
- Create `scripts/setup-test-db.sh` — create + push schema to the test DB.
- Create `tests/helpers/testDb.ts` — `resetDb()` (guarded truncate) + re-exports `db`, `pool`.
- Create `tests/unit/sanitizeText.test.ts` — harness-proving unit test (no DB).
- Create `tests/integration/harness.test.ts` — app-import smoke (no DB).
- Create `tests/integration/auth-session.test.ts` — session create/validate/expire + auth 401s.
- Create `tests/integration/csrf.test.ts` — CSRF 403/200.
- Create `tests/integration/authz-idor.test.ts` — staged (skipped) IDOR test for Plan 3.
- Modify `package.json` — add `test` / `test:run` scripts + dev deps.

---

### Task 1: Install Vitest harness and prove it runs (no DB)

**Files:**
- Modify: `package.json`
- Create: `vitest.config.ts`
- Create: `tests/unit/sanitizeText.test.ts`

- [ ] **Step 1: Install dev dependencies**

Run:
```bash
cd /path/to/GeoWhisper
npm install -D vitest supertest @types/supertest vite-tsconfig-paths
```
Expected: installs succeed; `package.json` devDependencies now include all four.

- [ ] **Step 2: Add test scripts to `package.json`**

In the `scripts` block, add these two entries (leave existing scripts untouched):
```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 3: Create `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";
import { config as loadEnv } from "dotenv";

// Load the dedicated test-database env (if present) so workers point at geowhisper_test.
const testEnv = loadEnv({ path: ".env.test" }).parsed ?? {};

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    // Pass test env explicitly so it reaches Vitest worker processes.
    env: { NODE_ENV: "test", ...testEnv },
    include: ["tests/**/*.test.ts"],
    // Integration tests share one Postgres; run files serially to avoid cross-file truncation races.
    fileParallelism: false,
    hookTimeout: 30000,
    testTimeout: 20000,
  },
});
```

- [ ] **Step 4: Write a passing unit test (proves the harness runs without a DB)**

Create `tests/unit/sanitizeText.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { sanitizeText } from "../../server/security";

describe("sanitizeText", () => {
  it("strips angle brackets", () => {
    const out = sanitizeText("<script>hi</script>");
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
  });

  it("truncates to maxLength and trims", () => {
    expect(sanitizeText("  hello  ")).toBe("hello");
    expect(sanitizeText("abcdef", 3)).toBe("abc");
  });
});
```

- [ ] **Step 5: Run the unit test and verify it passes**

Run: `npx vitest run tests/unit/sanitizeText.test.ts`
Expected: 2 passed. If `sanitizeText` cannot be imported, confirm its export in `server/security.ts` and fix the import path — do NOT change the harness design.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json vitest.config.ts tests/unit/sanitizeText.test.ts
git commit -m "test: add Vitest+supertest harness with a unit test

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Refactor the entry point into a `createApp()` factory

**Files:**
- Create: `server/app.ts`
- Modify: `server/index.ts`
- Possibly modify: any file importing `runtimeOrigins`

This is a **move refactor** — preserve middleware order and behavior exactly. Do not rewrite logic.

- [ ] **Step 1: Find importers of `runtimeOrigins`**

Run: `grep -rn "runtimeOrigins" server client shared`
Expected: note every file that imports `runtimeOrigins` from `./index` (besides its definition). These imports must be repointed to `./app` in Step 4.

- [ ] **Step 2: Create `server/app.ts`**

Create the file with this exact skeleton, then **move the bodies verbatim** from `server/index.ts` as annotated (moving — not copying — so nothing is duplicated):

```ts
import express, { type Express, type Request, Response, NextFunction } from "express";
import type { Server } from "http";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import cookieParser from "cookie-parser";
import crypto from "crypto";
import { registerRoutes } from "./routes";
import { log } from "./vite";
import { ipPseudonymizationMiddleware } from "./ipPseudonymization";

// MOVE here from server/index.ts: the `export const runtimeOrigins = new Set(...)`
// block and the lines that `.add(...)` origins to it (current lines 57–81).
// Keep it exported.

export async function createApp(): Promise<{ app: Express; server: Server }> {
  const app = express();

  // MOVE here verbatim, in order, from server/index.ts:
  //   - app.set('trust proxy', 1)                         (line 25)
  //   - app.use(ipPseudonymizationMiddleware)             (line 30)
  //   - app.use(compression({...}))                       (lines 34–42)
  //   - the production HTTPS-redirect block               (lines 45–53)
  //   - const corsMiddleware = cors({...})                (lines 84–111)
  //   - CSP nonce middleware                              (lines 115–123)
  //   - helmet middleware                                 (lines 126–181)
  //   - app.use('/api', corsMiddleware)                   (line 185)
  //   - app.use(cookieParser())                           (line 188)
  //   - express.json / urlencoded                         (lines 190–191)
  //   - the request-logging middleware                    (lines 193–223)

  const server = await registerRoutes(app);

  // MOVE here verbatim: the error-handling middleware (lines 229–253).

  return { app, server };
}
```

- [ ] **Step 3: Rewrite `server/index.ts` as a thin bootstrap**

Replace the entire contents of `server/index.ts` with:
```ts
// Must be first: loads .env before any sibling import (e.g. ./db) is evaluated.
import "./loadEnv";

import path from "path";
import fs from "fs";
import { parse as parseHtml } from "node-html-parser";
import { type Request, Response } from "express";
import { createApp } from "./app";
import { setupVite, log } from "./vite";
import { initializeTriviabot } from "./initializeTriviabot";
import { initializeSupportbot } from "./initializeSupportbot";
import { db } from "./db";
import { triviaGameSessions } from "@shared/schema";
import { eq, sql, lt, and } from "drizzle-orm";

try {
  const { app, server } = await createApp();

  // MOVE here verbatim from the old index.ts: the dev/prod Vite-vs-static block
  // (old lines 258–362), then the listen Promise (368–385), then bot init
  // (387–403), then the stale-trivia-session setInterval (405–428), then
  // "All initialization complete" log + the graceful-shutdown / process
  // signal handlers (430–460).
} catch (error) {
  console.error("Fatal error during server initialization:", error);
  process.exit(1);
}
```
Keep every moved block byte-for-byte; only their location changes. The `parseHtml`, `path`, `fs`, `db`, `triviaGameSessions`, drizzle operators, and bot imports are all used by the moved blocks — leave them imported here. Remove any import that is now unused (e.g. `helmet`, `cors`, `compression`, `cookieParser`, `crypto`, `express`, `ipPseudonymizationMiddleware`, `registerRoutes` moved to `app.ts`).

- [ ] **Step 4: Repoint `runtimeOrigins` importers**

For each file found in Step 1 that imported `runtimeOrigins` from `./index` (or `../server/index` etc.), change the import to come from the corresponding `app` path. Re-run `grep -rn "runtimeOrigins" server client shared` and confirm no import still targets `index`.

- [ ] **Step 5: Type-check**

Run: `npm run check`
Expected: exit 0. Fix any unused-import or path errors introduced by the move.

- [ ] **Step 6: Smoke-test the real server still boots and serves**

Run:
```bash
npm run dev & DEV_PID=$!; sleep 8
curl -fsS http://localhost:5001/api/health/trivia && echo " HEALTH_OK"
kill $DEV_PID
```
Expected: health JSON + `HEALTH_OK`. (Port 5001 per local `.env`.) If it fails to boot, the move broke ordering — compare against the original block order before continuing.

- [ ] **Step 7: Verify the production build still compiles**

Run: `npm run build`
Expected: exit 0, `dist/index.js` produced.

- [ ] **Step 8: Commit**

```bash
git add server/app.ts server/index.ts
# add any files whose runtimeOrigins import changed:
git add -A
git commit -m "refactor(server): extract createApp() factory so the app is importable for tests

No behavior change: middleware order, routes, and startup preserved; only
listen/bots/intervals remain in index.ts bootstrap.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: App-import smoke test (no DB)

**Files:**
- Create: `tests/integration/harness.test.ts`

This proves `createApp()` wires the middleware stack correctly without needing the test database (the request never reaches a DB call).

- [ ] **Step 1: Write the test**

Create `tests/integration/harness.test.ts`:
```ts
import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});

describe("app harness", () => {
  it("returns 401 for an authenticated route with no session token", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/no session token/i);
  });

  it("applies security headers (helmet CSP present)", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.headers["content-security-policy"]).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run and verify it passes**

Run: `npx vitest run tests/integration/harness.test.ts`
Expected: 2 passed. Note: importing `createApp` pulls in `server/db.ts`, which requires `DATABASE_URL`. If this errors with "DATABASE_URL must be set", complete Task 4 Step 1–2 first (create `.env.test`) — the harness env load depends on it. If so, reorder locally but keep the commit here.

- [ ] **Step 3: Commit**

```bash
git add tests/integration/harness.test.ts
git commit -m "test: app-import harness smoke (401 on unauthenticated route, CSP header)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Test-database infrastructure

**Files:**
- Create: `.env.test.example`
- Modify: `.gitignore`
- Create: `scripts/setup-test-db.sh`
- Create: `tests/helpers/testDb.ts`

- [ ] **Step 1: Create `.env.test.example` and ignore the real `.env.test`**

Create `.env.test.example`:
```
# Copy to .env.test (gitignored). Use a DEDICATED test database — it is TRUNCATED between tests.
# The database name MUST contain "test" (resetDb() refuses to truncate otherwise).
DATABASE_URL=postgresql://localhost:5433/geowhisper_test
NODE_ENV=test
```
Append to `.gitignore` (if not already present): a line containing `.env.test`.

- [ ] **Step 2: Create the real `.env.test` locally**

Copy `.env.test.example` to `.env.test` and set `DATABASE_URL` to your local test DB (same Postgres on port 5433, database `geowhisper_test`, with your local role). This file is gitignored.

- [ ] **Step 3: Create `scripts/setup-test-db.sh`**

```bash
#!/usr/bin/env bash
set -euo pipefail
# Creates the test database (if missing) and pushes the Drizzle schema to it.
# Usage: bash scripts/setup-test-db.sh
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env.test ]; then
  echo "ERROR: .env.test not found. Copy .env.test.example and set DATABASE_URL." >&2
  exit 1
fi
# shellcheck disable=SC1091
set -a; . ./.env.test; set +a

case "$DATABASE_URL" in
  *test*) ;;
  *) echo "ERROR: DATABASE_URL does not look like a test DB (must contain 'test'): $DATABASE_URL" >&2; exit 1 ;;
esac

DB_NAME="$(basename "${DATABASE_URL%%\?*}")"
echo "Ensuring test database '$DB_NAME' exists..."
createdb "$DB_NAME" 2>/dev/null || echo "(database already exists)"

echo "Pushing Drizzle schema to test DB..."
DATABASE_URL="$DATABASE_URL" npx drizzle-kit push

echo "Test DB ready."
```
Then run it:
```bash
chmod +x scripts/setup-test-db.sh
bash scripts/setup-test-db.sh
```
Expected: "Test DB ready." If `drizzle-kit push` prompts, accept the schema creation (fresh DB). If PostGIS-related warnings appear, they are non-fatal for these tests.

- [ ] **Step 4: Create `tests/helpers/testDb.ts`**

```ts
import { pool, db } from "../../server/db";

/**
 * Truncate every table in the public schema. GUARDED: refuses to run unless the
 * connection string names a test database, to prevent wiping a real DB.
 */
export async function resetDb(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  if (!/test/i.test(url)) {
    throw new Error(`resetDb() refused: DATABASE_URL is not a test database: ${url}`);
  }
  const { rows } = (await pool.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
  )) as { rows: Array<{ tablename: string }> };
  const tables = rows.map((r) => `"${r.tablename}"`);
  if (tables.length === 0) return;
  await pool.query(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
}

export { pool, db };
```
Note: `pool.query` is typed loosely in `server/db.ts`; the cast above keeps the helper type-clean without `any` on call sites.

- [ ] **Step 5: Verify the helper compiles and connects**

Run:
```bash
npm run check
npx vitest run tests/integration/harness.test.ts
```
Expected: `check` exits 0; harness test still 2 passed (now with `.env.test` present, the DB import succeeds cleanly).

- [ ] **Step 6: Commit**

```bash
git add .env.test.example .gitignore scripts/setup-test-db.sh tests/helpers/testDb.ts
git commit -m "test: add test-DB setup script and guarded resetDb() helper

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Auth / session / CSRF integration tests

**Files:**
- Create: `tests/integration/auth-session.test.ts`
- Create: `tests/integration/csrf.test.ts`

Helper note: extract the `sessionToken` from a `POST /api/users/anonymous` response either from `res.body.sessionToken` or the `set-cookie` header. Use `res.body.sessionToken` and send it back as a cookie via `.set("Cookie", \`sessionToken=${token}\`)`.

- [ ] **Step 1: Write `tests/integration/auth-session.test.ts`**

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { anonymousSessions } from "@shared/schema";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

async function createAnonUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"] });
  return res;
}

describe("anonymous session", () => {
  it("creates a session: returns a 64-hex token and sets an httpOnly cookie", async () => {
    const res = await createAnonUser("alice_test");
    expect(res.status).toBeLessThan(400);
    expect(res.body.sessionToken).toMatch(/^[a-f0-9]{64}$/);
    const setCookie = res.headers["set-cookie"]?.join(";") ?? "";
    expect(setCookie).toMatch(/sessionToken=/);
    expect(setCookie).toMatch(/HttpOnly/i);
  });

  it("validates the session token on an authenticated route", async () => {
    const { body } = await createAnonUser("bob_test");
    const res = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${body.sessionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.csrfToken).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects an expired session token with 401", async () => {
    const { body } = await createAnonUser("carol_test");
    // Insert an expired session row for the same user with a fresh token.
    const userId = body.user.id;
    const expiredToken = "e".repeat(64);
    await db.insert(anonymousSessions).values({
      userId,
      sessionToken: expiredToken,
      expiresAt: new Date(Date.now() - 60_000),
    });
    const res = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${expiredToken}`);
    expect(res.status).toBe(401);
  });

  it("rejects an unknown/invalid token with 401", async () => {
    const res = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${"f".repeat(64)}`);
    expect(res.status).toBe(401);
  });

  it("returns 401 with a clear message when no token is provided", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/no session token/i);
  });
});
```

- [ ] **Step 2: Run it**

Run: `npx vitest run tests/integration/auth-session.test.ts`
Expected: 5 passed. If "create" returns ≥400, inspect `res.body` — the username rules are 3–15 chars `[A-Za-z0-9_-]`; adjust the test usernames if needed (keep them within rules). If the expired-session insert fails on a column, confirm `anonymousSessions` columns (`userId`, `sessionToken`, `expiresAt`) against `shared/schema.ts`.

- [ ] **Step 3: Write `tests/integration/csrf.test.ts`**

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

async function newSession(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"] });
  return res.body.sessionToken as string;
}

describe("CSRF protection on a state-changing route (POST /api/users/location)", () => {
  it("rejects a state-changing POST without an X-CSRF-Token header (403)", async () => {
    const token = await newSession("dave_test");
    const res = await request(app)
      .post("/api/users/location")
      .set("Cookie", `sessionToken=${token}`)
      .send({ latitude: 23.8, longitude: 90.4 });
    expect(res.status).toBe(403);
  });

  it("accepts the POST when a valid CSRF token is supplied", async () => {
    const token = await newSession("erin_test");
    const csrfRes = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${token}`);
    const csrf = csrfRes.body.csrfToken as string;
    const res = await request(app)
      .post("/api/users/location")
      .set("Cookie", `sessionToken=${token}`)
      .set("X-CSRF-Token", csrf)
      .send({ latitude: 23.8, longitude: 90.4 });
    expect(res.status).not.toBe(403);
    expect(res.status).toBeLessThan(500);
  });
});
```

- [ ] **Step 4: Run it**

Run: `npx vitest run tests/integration/csrf.test.ts`
Expected: 2 passed. If the positive case returns an unexpected 4xx (not 403), inspect `res.body` for the location endpoint's expected payload and adjust `latitude`/`longitude` to satisfy `validateCoordinates`; the assertion only requires "not 403 and < 500".

- [ ] **Step 5: Run the full suite**

Run: `npm test`
Expected: all tests across `tests/` pass (unit + harness + auth-session + csrf). If Vitest warns about open handles/timers from `registerRoutes`, that is acceptable — `vitest run` still exits. If it hangs >30s, add `afterAll(async () => { const { pool } = await import("../helpers/testDb"); await pool.end(); })` to the integration files.

- [ ] **Step 6: Commit**

```bash
git add tests/integration/auth-session.test.ts tests/integration/csrf.test.ts
git commit -m "test: auth/session lifecycle + CSRF enforcement integration tests

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Stage the IDOR test for Plan 3 + record outcome

**Files:**
- Create: `tests/integration/authz-idor.test.ts`
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Write the staged (skipped) IDOR test**

Create `tests/integration/authz-idor.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

async function newUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"] });
  return { id: res.body.user.id as string, token: res.body.sessionToken as string };
}

// SKIPPED: documents the IDOR on GET /api/users/:id (audit §5).
// Plan 3 adds the authorization fix, then un-skips this test and makes it pass.
describe.skip("IDOR: GET /api/users/:id authorization (enabled in Plan 3)", () => {
  it("does not let user A read user B's full profile without authorization", async () => {
    const a = await newUser("frank_test");
    const b = await newUser("grace_test");
    const res = await request(app)
      .get(`/api/users/${b.id}`)
      .set("Cookie", `sessionToken=${a.token}`);
    // Post-fix expectation: cross-user profile access is forbidden.
    expect(res.status).toBe(403);
  });
});
```

- [ ] **Step 2: Confirm the suite stays green (skipped test does not fail)**

Run: `npm test`
Expected: all active tests pass; the IDOR block reports as skipped.

- [ ] **Step 3: Record the Testing outcome in the audit report**

Edit `technical-due-diligence-audit_2026-05-30.md`: in the "### 4. Testing" section, append:
`> 2026-05-30 (Tier 1): Vitest+supertest harness added; auth/session/CSRF slice now covered, IDOR test staged (skipped) for Plan 3. Testing is now ~2 (security-critical slice); full breadth (messaging/ban/rate-limit/E2E) deferred to Tier 2.`

- [ ] **Step 4: Commit**

```bash
git add tests/integration/authz-idor.test.ts technical-due-diligence-audit_2026-05-30.md
git commit -m "test: stage IDOR authz test (skipped) for Plan 3; record Testing outcome

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W8 (Tier-1 slice)** — "anonymous session create/validate/expire, CSRF enforcement, authorization (incl. the IDOR)" plus the enabling harness. Magic-link/password-login deeper coverage and messaging/ban/rate-limit breadth are correctly **deferred** (spec marks the slice 🔴, breadth 🟡). The IDOR is staged (skipped) rather than fixed here because Plan 3 (W2) owns the fix — matches the spec's deliberate Plan 2→Plan 3 TDD sequencing.
- **Placeholder scan:** Every test has real assertions and real code. The two adaptive notes (Task 5 Step 2/4 "adjust usernames/coords if a payload rule differs") are bounded fallbacks with explicit rules, not placeholders. The Task 2 move-refactor uses exact source line ranges rather than re-pasting ~200 lines verbatim — deliberate, to avoid transcription error; the order is fully enumerated.
- **Consistency:** `createApp()` signature (`{ app, server }`) is used identically across `server/index.ts` and all integration tests. `resetDb()`/`db`/`pool` come from one helper. Cookie name `sessionToken` and header `X-CSRF-Token` match the verified codebase.
- **Scope:** Standalone and testable (`npm test` green). Depends on Plan 1 only insofar as it runs on the patched tree; introduces no security fixes (Plan 3's job).
