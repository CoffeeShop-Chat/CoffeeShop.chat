# Choose a Server — Plan 1 of 3: Server ("About This Server") and Admin Block

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every server a public "about this server" answer (`GET /api/server-info`) that an app can use to tell a CoffeeShop server from any other website, and let the owner set the server's name and operator in the admin panel.

**Architecture:** One new module, `server/serverInfo.ts`, owns the stored identity (a `server_settings` row with key `identity`), a pure `buildServerInfo()` that assembles the response, and the public route. The three feature flags are read from the modules that already own them (`notificationService`, `attestation`, `entitlements`) through one small accessor each. The admin block is a second fieldset above the existing Joining form, with its text handling in a pure, unit-tested module.

**Tech Stack:** Express 4, Drizzle ORM (Postgres), Zod 4, Vitest + supertest, React 18 + shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-12-01-choose-a-server-design.md` §2 (and §7 for the server docs)
**Next plans:** `2026-12-08-choose-a-server-2-mobile-store.md` (the app reads its address from a store), `2026-12-08-choose-a-server-3-mobile-screens.md` (the screens, share link, self-hosting guide).

## Global Constraints

- Response shape of `GET /api/server-info`, verbatim from the spec: `{ software, apiVersion, name, operator: { name, contact }, join: { rule, venueName, radiusMeters }, features: { pushProjectId, beanEarning, voiceNotes }, links: { terms, privacy, childSafety } }`.
- `software` is exactly `'coffeeshop'`. `apiVersion` is `1`, a constant in `shared/constants.ts`; it rises **only** when a change would break an app that is already installed.
- `links` is exactly `{ terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md' }`.
- The endpoint is public (no session, no CSRF) and sends `Cache-Control: public, max-age=300`.
- `join` has the same shape as `GET /api/join/policy`: venue coordinates are **never** in it.
- With no stored identity, `name` is the request's host name and both operator fields are `null`.
- `features.beanEarning` is `true` only when a real attestation verifier is installed (never for the built-in stub). `features.pushProjectId` is the Firebase project id, or `null` when push is not configured.
- The CORS and CSRF behaviour of the existing API is unchanged.
- **No schema change.** `server_settings` already exists; this plan only adds a row key (`identity`). Do not run `db:push`.
- Field limits (not in the spec; chosen here): server name 60 characters, operator name 80, contact 200. All three are optional.
- Zod is v4: use `.issues` (not `.errors`); a `.default()` survives `.partial()` — do not derive a partial "update" schema from `serverIdentitySchema`. `PUT` replaces the whole identity.
- The client must not import **values** from `@shared/schema` (it would pull Drizzle into the browser bundle). Import **types** only (`import type`).
- No new visual language in the admin panel: reuse the classes already used by the venue fieldset in `JoiningSettings.tsx`.
- The repository is public: no real addresses, emails or secrets in tests or docs. Use `chat.example.org`, `Riverside Café`, `hello@example.org`. Never write an admin panel address; if one is needed, write `<ADMIN_PANEL_PATH>`.
- Run from the repo root. Integration tests need the test DB (`bash scripts/setup-test-db.sh` once).
- Branch: `feat/choose-a-server-server` from `main`. Commit after every task. Do not push or open a PR unless the founder asks.

## File Structure

| File | Responsibility |
|---|---|
| `shared/constants.ts` (modify) | `API_VERSION` |
| `shared/schema.ts` (modify) | `serverIdentitySchema`, `ServerIdentity`, `ServerInfo` |
| `server/serverInfo.ts` (create) | stored identity, `buildServerInfo`, `GET /api/server-info` |
| `server/notificationService.ts` (modify) | `getPushProjectId()` |
| `server/attestation.ts` (modify) | `isAttestationConfigured()` |
| `server/entitlements.ts` (modify) | `VOICE_NOTES_AVAILABLE` |
| `server/routes.ts` (modify) | registers the public route |
| `server/adminRoutes.ts` (modify) | `GET` / `PUT /api/admin/server-identity` |
| `client/src/lib/serverIdentity.ts` (create) | admin form: text → identity, save-error text |
| `client/src/components/admin/ServerIdentitySettings.tsx` (create) | the "Server" block |
| `client/src/pages/admin.tsx` (modify) | shows the block above the Joining form |
| `tests/unit/serverInfo.test.ts` (create) | schema, `buildServerInfo`, the two flag accessors |
| `tests/unit/pushProjectId.test.ts` (create) | `getPushProjectId()` against a mocked Firebase |
| `tests/integration/serverInfo.test.ts` (create) | the public endpoint |
| `tests/integration/adminServerIdentity.test.ts` (create) | admin read/write, validation, audit |
| `tests/unit/clientServerIdentity.test.ts` (create) | the admin form's pure module |

---

### Task 1: Contract, flag accessors and the pure builder

**Files:**
- Modify: `shared/constants.ts` (after `BEAN_REASONS`, ~line 26), `shared/schema.ts` (after `PublicJoinPolicy`, ~line 1202)
- Modify: `server/attestation.ts` (after `setAttestationVerifier`, ~line 52), `server/entitlements.ts` (`hasVoiceAccess`, ~line 72), `server/notificationService.ts` (after `initializeFirebase()` is called, ~line 47)
- Create: `server/serverInfo.ts`
- Test: `tests/unit/serverInfo.test.ts`, `tests/unit/pushProjectId.test.ts`

**Interfaces:**
- Consumes: `serverSettings`, `PublicJoinPolicy` (`shared/schema.ts`); `getJoinPolicy`, `toPublicJoinPolicy` (`server/joinPolicy.ts`).
- Produces:
  - `API_VERSION: number` (`shared/constants.ts`)
  - `serverIdentitySchema`, `type ServerIdentity = { name: string | null; operatorName: string | null; operatorContact: string | null }`, `type ServerInfo` (`shared/schema.ts`)
  - `isAttestationConfigured(): boolean` (`server/attestation.ts`)
  - `VOICE_NOTES_AVAILABLE: boolean` (`server/entitlements.ts`)
  - `getPushProjectId(): string | null` (`server/notificationService.ts`)
  - `EMPTY_IDENTITY`, `getServerIdentity(): Promise<ServerIdentity>`, `setServerIdentity(input: unknown, adminUserId: string | null): Promise<ServerIdentity>`, `buildServerInfo(input): ServerInfo` (`server/serverInfo.ts`)

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull --ff-only origin main && git checkout -b feat/choose-a-server-server
```

- [ ] **Step 2: Write the failing unit tests**

Create `tests/unit/serverInfo.test.ts`:

```ts
import { describe, it, expect, afterEach } from "vitest";
import { API_VERSION } from "@shared/constants";
import { serverIdentitySchema } from "@shared/schema";
import { buildServerInfo, EMPTY_IDENTITY } from "../../server/serverInfo";
import {
  isAttestationConfigured,
  setAttestationVerifier,
  StubAttestationVerifier,
  CompositeAttestationVerifier,
} from "../../server/attestation";
import { VOICE_NOTES_AVAILABLE, hasVoiceAccess } from "../../server/entitlements";

describe("API_VERSION", () => {
  it("is 1: the first formal version of the interface", () => {
    expect(API_VERSION).toBe(1);
  });
});

describe("serverIdentitySchema", () => {
  it("defaults every field to null", () => {
    expect(serverIdentitySchema.parse({})).toEqual(EMPTY_IDENTITY);
    expect(EMPTY_IDENTITY).toEqual({ name: null, operatorName: null, operatorContact: null });
  });
  it("trims, and stores an empty or blank value as null", () => {
    expect(serverIdentitySchema.parse({ name: "  Riverside Café  ", operatorName: "", operatorContact: "   " })).toEqual({
      name: "Riverside Café",
      operatorName: null,
      operatorContact: null,
    });
  });
  it("enforces the length limits after trimming (60 / 80 / 200)", () => {
    expect(serverIdentitySchema.safeParse({ name: "x".repeat(60) }).success).toBe(true);
    expect(serverIdentitySchema.safeParse({ name: ` ${"x".repeat(60)} ` }).success).toBe(true);
    expect(serverIdentitySchema.safeParse({ name: "x".repeat(61) }).success).toBe(false);
    expect(serverIdentitySchema.safeParse({ operatorName: "x".repeat(81) }).success).toBe(false);
    expect(serverIdentitySchema.safeParse({ operatorContact: "x".repeat(201) }).success).toBe(false);
  });
  it("rejects anything that is not text", () => {
    expect(serverIdentitySchema.safeParse({ name: 5 }).success).toBe(false);
    expect(serverIdentitySchema.safeParse(null).success).toBe(false);
  });
});

describe("buildServerInfo", () => {
  const base = {
    host: "chat.example.org",
    identity: EMPTY_IDENTITY,
    join: { rule: "open" as const, venueName: null, radiusMeters: null },
    pushProjectId: null,
    beanEarning: false,
    voiceNotes: false,
  };

  it("with no identity the name is the host and the operator is unknown", () => {
    expect(buildServerInfo(base)).toEqual({
      software: "coffeeshop",
      apiVersion: API_VERSION,
      name: "chat.example.org",
      operator: { name: null, contact: null },
      join: { rule: "open", venueName: null, radiusMeters: null },
      features: { pushProjectId: null, beanEarning: false, voiceNotes: false },
      links: { terms: "/TOS.md", privacy: "/PRIVACY.md", childSafety: "/CHILD-SAFETY.md" },
    });
  });

  it("uses the stored name and operator when there are any", () => {
    const info = buildServerInfo({
      ...base,
      identity: { name: "Riverside Café", operatorName: "Riverside Café Ltd", operatorContact: "hello@example.org" },
    });
    expect(info.name).toBe("Riverside Café");
    expect(info.operator).toEqual({ name: "Riverside Café Ltd", contact: "hello@example.org" });
  });

  it("passes the joining rule and the feature flags through", () => {
    const info = buildServerInfo({
      ...base,
      join: { rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 },
      pushProjectId: "demo-push-project",
      beanEarning: true,
      voiceNotes: true,
    });
    expect(info.join).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
    expect(info.features).toEqual({ pushProjectId: "demo-push-project", beanEarning: true, voiceNotes: true });
  });
});

describe("isAttestationConfigured", () => {
  afterEach(() => setAttestationVerifier(new StubAttestationVerifier()));

  it("is false while the built-in stub is in place", () => {
    setAttestationVerifier(new StubAttestationVerifier());
    expect(isAttestationConfigured()).toBe(false);
  });
  it("is true once a real verifier is installed", () => {
    setAttestationVerifier(new CompositeAttestationVerifier({ android: { verify: async () => true } }));
    expect(isAttestationConfigured()).toBe(true);
  });
});

describe("VOICE_NOTES_AVAILABLE", () => {
  it("is the one switch behind hasVoiceAccess (Phase 1: off)", () => {
    expect(VOICE_NOTES_AVAILABLE).toBe(false);
    expect(hasVoiceAccess({ id: "u1" })).toBe(VOICE_NOTES_AVAILABLE);
  });
});
```

Create `tests/unit/pushProjectId.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";

// initializeFirebase() runs when notificationService is imported, and only marks
// Firebase as ready when a project id is present. vi.hoisted runs before that import.
vi.hoisted(() => {
  process.env.FIREBASE_PROJECT_ID = "demo-push-project";
  delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
});

// A test must never reach Firebase.
vi.mock("firebase-admin", () => ({
  default: {
    initializeApp: vi.fn(),
    credential: { cert: vi.fn() },
    app: () => ({ options: { projectId: "demo-push-project" } }),
  },
}));

import { getPushProjectId } from "../../server/notificationService";

describe("getPushProjectId", () => {
  it("reports the Firebase project this server sends push through", () => {
    expect(getPushProjectId()).toBe("demo-push-project");
  });
});
```

- [ ] **Step 3: Run to verify they fail**

Run: `npx vitest run tests/unit/serverInfo.test.ts tests/unit/pushProjectId.test.ts`
Expected: FAIL — `../../server/serverInfo` cannot be resolved, and `getPushProjectId` is not exported.

- [ ] **Step 4: Add the shared contract**

In `shared/constants.ts`, add directly after the `export const BEAN_REASONS = ...` line:

```ts

// API contract version, reported by GET /api/server-info. Raise it ONLY when a
// change would break an app that is already installed (a removed or renamed
// field, a changed meaning). Adding an endpoint or an optional field does not
// count. The mobile app mirrors this value in mobile/src/types/constants.ts.
export const API_VERSION = 1;
```

In `shared/schema.ts`, add directly after the `export type PublicJoinPolicy = ...` line:

```ts

// ── Server identity ("about this server") ───────────────────────────────────
// Stored in server_settings under the key 'identity'; published by GET /api/server-info.
// Every field is optional: blank text is stored as null.
const identityText = (max: number) =>
  z.string().trim().max(max).nullable().default(null).transform((v) => (v ? v : null));

export const serverIdentitySchema = z.object({
  name: identityText(60),
  operatorName: identityText(80),
  operatorContact: identityText(200),
});
export type ServerIdentity = z.infer<typeof serverIdentitySchema>;

/** The body of GET /api/server-info. */
export type ServerInfo = {
  software: "coffeeshop";
  apiVersion: number;
  name: string;
  operator: { name: string | null; contact: string | null };
  join: PublicJoinPolicy;
  features: { pushProjectId: string | null; beanEarning: boolean; voiceNotes: boolean };
  links: { terms: string; privacy: string; childSafety: string };
};
```

- [ ] **Step 5: Add the three flag accessors**

In `server/attestation.ts`, add directly after the `export function setAttestationVerifier(...)` line:

```ts

/** True once a real verifier is installed (initAttestation(), or a test); false
 *  while the load-time stub is in place. Published as features.beanEarning. */
export function isAttestationConfigured(): boolean {
  return !(verifier instanceof StubAttestationVerifier);
}
```

In `server/entitlements.ts`, add directly **before** the `/**` comment that begins `Does the user have access to voice notes?`:

```ts
/** Whether this server offers voice notes at all. Phase 1: off for everyone.
 *  Published as features.voiceNotes by GET /api/server-info. Typed as boolean
 *  (not the literal false) so callers do not narrow it away. */
export const VOICE_NOTES_AVAILABLE: boolean = false;

```

and, in the function below that comment, replace:

```ts
export function hasVoiceAccess(_user: Pick<User, "id">): boolean {
  return false;
}
```

with:

```ts
export function hasVoiceAccess(_user: Pick<User, "id">): boolean {
  return VOICE_NOTES_AVAILABLE;
}
```

In `server/notificationService.ts`, add directly after the `initializeFirebase();` call that follows the `// Call initialization on module load` comment:

```ts

/** The Firebase project this server sends push through, or null when push is not
 *  configured. Published as features.pushProjectId so an app can tell whether its
 *  own device tokens would work here. A project id is not a secret. */
export function getPushProjectId(): string | null {
  if (!firebaseInitialized) return null;
  try {
    const id = admin.app().options.projectId;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 6: Write `server/serverInfo.ts`**

Create `server/serverInfo.ts`:

```ts
// "About this server": who runs it, how to join, and what works here.
// GET /api/server-info lets an app tell a CoffeeShop server from any other website.
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { safeDbError } from "./logger";
import { API_VERSION } from "../shared/constants";
import {
  serverSettings,
  serverIdentitySchema,
  type PublicJoinPolicy,
  type ServerIdentity,
  type ServerInfo,
} from "../shared/schema";
import { getJoinPolicy, toPublicJoinPolicy } from "./joinPolicy";
import { getPushProjectId } from "./notificationService";
import { isAttestationConfigured } from "./attestation";
import { VOICE_NOTES_AVAILABLE } from "./entitlements";

const IDENTITY_KEY = "identity";

export const EMPTY_IDENTITY: ServerIdentity = { name: null, operatorName: null, operatorContact: null };

const LINKS = { terms: "/TOS.md", privacy: "/PRIVACY.md", childSafety: "/CHILD-SAFETY.md" } as const;

/** Stored identity; all-null when no row exists or the row cannot be read. It is
 *  display text only, so an unreadable row falls back instead of failing. */
export async function getServerIdentity(): Promise<ServerIdentity> {
  const [row] = await db
    .select({ value: serverSettings.value })
    .from(serverSettings)
    .where(eq(serverSettings.key, IDENTITY_KEY))
    .limit(1);
  if (!row) return EMPTY_IDENTITY;
  const parsed = serverIdentitySchema.safeParse(row.value);
  if (!parsed.success) {
    console.error("Stored server identity is invalid; showing the host name until an admin saves it again");
    return EMPTY_IDENTITY;
  }
  return parsed.data;
}

/** Validate and store. Throws ZodError on invalid input. */
export async function setServerIdentity(input: unknown, adminUserId: string | null): Promise<ServerIdentity> {
  const identity = serverIdentitySchema.parse(input);
  const now = new Date();
  await db
    .insert(serverSettings)
    .values({ key: IDENTITY_KEY, value: identity, updatedAt: now, updatedBy: adminUserId })
    .onConflictDoUpdate({
      target: serverSettings.key,
      set: { value: identity, updatedAt: now, updatedBy: adminUserId },
    });
  return identity;
}

/** The whole response, from plain inputs. Pure, so the shape is unit-testable. */
export function buildServerInfo(input: {
  host: string;
  identity: ServerIdentity;
  join: PublicJoinPolicy;
  pushProjectId: string | null;
  beanEarning: boolean;
  voiceNotes: boolean;
}): ServerInfo {
  return {
    software: "coffeeshop",
    apiVersion: API_VERSION,
    name: input.identity.name ?? input.host,
    operator: { name: input.identity.operatorName, contact: input.identity.operatorContact },
    join: input.join,
    features: {
      pushProjectId: input.pushProjectId,
      beanEarning: input.beanEarning,
      voiceNotes: input.voiceNotes,
    },
    links: { ...LINKS },
  };
}

/** Public: no session, no CSRF. Cacheable for five minutes. */
export function registerServerInfoRoutes(app: Express): void {
  app.get("/api/server-info", async (req, res) => {
    try {
      const [identity, policy] = await Promise.all([getServerIdentity(), getJoinPolicy()]);
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json(
        buildServerInfo({
          host: req.hostname,
          identity,
          join: toPublicJoinPolicy(policy),
          pushProjectId: getPushProjectId(),
          beanEarning: isAttestationConfigured(),
          voiceNotes: VOICE_NOTES_AVAILABLE,
        }),
      );
    } catch (error) {
      console.error("Server info error:", safeDbError(error));
      res.status(500).json({ message: "Failed to load server info" });
    }
  });
}
```

- [ ] **Step 7: Run the tests and type-check**

Run: `npx vitest run tests/unit/serverInfo.test.ts tests/unit/pushProjectId.test.ts tests/unit/hasVoiceAccess.test.ts tests/unit/attestation.test.ts && npm run check`
Expected: all four files PASS; `tsc` prints nothing.

- [ ] **Step 8: Commit**

```bash
git add shared/constants.ts shared/schema.ts server/attestation.ts server/entitlements.ts server/notificationService.ts server/serverInfo.ts tests/unit/serverInfo.test.ts tests/unit/pushProjectId.test.ts
git commit -m "feat(server): server identity, API_VERSION and the server-info builder"
```

---

### Task 2: `GET /api/server-info`

**Files:**
- Modify: `server/routes.ts` (import near line 69; registration near line 1319)
- Test: `tests/integration/serverInfo.test.ts`

**Interfaces:**
- Consumes: `registerServerInfoRoutes(app)`, `setServerIdentity` (Task 1); `setJoinPolicy` (`server/joinPolicy.ts`); `setAttestationVerifier`, `StubAttestationVerifier`, `CompositeAttestationVerifier` (`server/attestation.ts`).
- Produces (HTTP): `GET /api/server-info` → `200` + the `ServerInfo` body, header `Cache-Control: public, max-age=300`.

- [ ] **Step 1: Write the failing integration test**

Create `tests/integration/serverInfo.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { serverSettings } from "@shared/schema";
import { setJoinPolicy } from "../../server/joinPolicy";
import { setServerIdentity } from "../../server/serverInfo";
import {
  setAttestationVerifier,
  StubAttestationVerifier,
  CompositeAttestationVerifier,
} from "../../server/attestation";

// Push configuration is replaced at the module boundary: a test must never reach Firebase.
const push = vi.hoisted(() => ({ projectId: null as string | null }));
vi.mock("../../server/notificationService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../server/notificationService")>();
  return { ...actual, getPushProjectId: () => push.projectId };
});

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  push.projectId = null;
});
afterEach(() => { setAttestationVerifier(new StubAttestationVerifier()); });
afterAll(async () => { await resetDb(); });

const VENUE = { venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 };
const get = () => request(app).get("/api/server-info").set("Host", "chat.example.org");

describe("GET /api/server-info", () => {
  it("answers anyone, without a session, with the full shape", async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      software: "coffeeshop",
      apiVersion: 1,
      name: "chat.example.org",
      operator: { name: null, contact: null },
      join: { rule: "open", venueName: null, radiusMeters: null },
      features: { pushProjectId: null, beanEarning: false, voiceNotes: false },
      links: { terms: "/TOS.md", privacy: "/PRIVACY.md", childSafety: "/CHILD-SAFETY.md" },
    });
  });

  it("is cacheable for five minutes", async () => {
    expect((await get()).headers["cache-control"]).toBe("public, max-age=300");
  });

  it("falls back to the request's host name when no name is stored", async () => {
    const r = await request(app).get("/api/server-info").set("Host", "another.example.org:8443");
    expect(r.body.name).toBe("another.example.org");
  });

  it("shows the stored name and operator", async () => {
    await setServerIdentity(
      { name: "Riverside Café", operatorName: "Riverside Café Ltd", operatorContact: "hello@example.org" },
      null,
    );
    const r = await get();
    expect(r.body.name).toBe("Riverside Café");
    expect(r.body.operator).toEqual({ name: "Riverside Café Ltd", contact: "hello@example.org" });
  });

  it("a stored row that cannot be read falls back to the host name instead of failing", async () => {
    await db.insert(serverSettings).values({ key: "identity", value: { name: 42 } });
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.name).toBe("chat.example.org");
    expect(r.body.operator).toEqual({ name: null, contact: null });
  });

  it("carries the joining rule exactly as /api/join/policy does, without venue coordinates", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await get();
    expect(r.body.join).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
    expect(r.body.join).toEqual((await request(app).get("/api/join/policy")).body);
    expect(JSON.stringify(r.body)).not.toContain("23.8103");
    expect(JSON.stringify(r.body)).not.toContain("90.4125");
  });

  it("beanEarning is true only when an attestation verifier is configured", async () => {
    expect((await get()).body.features.beanEarning).toBe(false);
    setAttestationVerifier(new CompositeAttestationVerifier({ android: { verify: async () => true } }));
    expect((await get()).body.features.beanEarning).toBe(true);
  });

  it("pushProjectId is the configured Firebase project, or null", async () => {
    expect((await get()).body.features.pushProjectId).toBeNull();
    push.projectId = "demo-push-project";
    expect((await get()).body.features.pushProjectId).toBe("demo-push-project");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/serverInfo.test.ts`
Expected: FAIL — every request answers `404 { message: "Not found" }` (the `/api/*` catch-all in `server/app.ts`).

- [ ] **Step 3: Register the route**

In `server/routes.ts`, add directly after the line `import { registerWellKnownRoutes } from "./wellKnown";`:

```ts
import { registerServerInfoRoutes } from "./serverInfo";
```

In the same file, add directly after the line `  registerWellKnownRoutes(app);`:

```ts

  // "About this server": public, lets an app tell a CoffeeShop server from any other website.
  registerServerInfoRoutes(app);
```

- [ ] **Step 4: Run the test and type-check**

Run: `npx vitest run tests/integration/serverInfo.test.ts tests/integration/apiNotFound.test.ts tests/integration/joinPolicy.test.ts && npm run check`
Expected: PASS (the new file has 8 tests); `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/serverInfo.test.ts
git commit -m "feat(server): GET /api/server-info"
```

---

### Task 3: Admin endpoints for the identity

**Files:**
- Modify: `server/adminRoutes.ts` (import near line 23; routes directly after the `PUT /api/admin/join-policy` handler, ~line 762)
- Test: `tests/integration/adminServerIdentity.test.ts`

**Interfaces:**
- Consumes: `getServerIdentity`, `setServerIdentity` (Task 1); `SETTINGS_AUDIT_TARGET_ID` (already declared in `server/adminRoutes.ts` above the joining-rule routes).
- Produces (HTTP):
  - `GET /api/admin/server-identity` → `{ name, operatorName, operatorContact }` (each `string | null`)
  - `PUT /api/admin/server-identity` (admin session + `X-CSRF-Token`) body: the same three fields → the stored identity; `400 { message: 'Invalid server details', errors }` on invalid input
  - audit action `update_server_identity`, details `{ name, operatorName, hasContact }`

- [ ] **Step 1: Write the failing integration test**

Create `tests/integration/adminServerIdentity.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";
import { adminActionLogs, serverSettings } from "@shared/schema";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

let adminCookie: string;
let csrf: string;
let adminId: string;
afterAll(async () => { await resetDb(); });
beforeEach(async () => {
  await resetDb();
  const seeded = await seedAdminSession();
  adminId = seeded.admin.userId;
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
});

const IDENTITY = { name: "Riverside Café", operatorName: "Riverside Café Ltd", operatorContact: "hello@example.org" };
const put = (body: unknown) =>
  request(app).put("/api/admin/server-identity").set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send(body as object);

describe("authz", () => {
  it("rejects without an admin session", async () => {
    expect((await request(app).get("/api/admin/server-identity")).status).toBe(401);
    expect((await request(app).put("/api/admin/server-identity").send(IDENTITY)).status).toBe(401);
  });
  it("PUT requires a CSRF token", async () => {
    const r = await request(app).put("/api/admin/server-identity").set("Cookie", adminCookie).send(IDENTITY);
    expect(r.status).toBe(403);
  });
});

describe("GET /api/admin/server-identity", () => {
  it("is all-null until something is saved", async () => {
    const r = await request(app).get("/api/admin/server-identity").set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: null, operatorName: null, operatorContact: null });
  });
});

describe("PUT /api/admin/server-identity", () => {
  it("saves, and the public endpoint shows it immediately", async () => {
    const r = await put(IDENTITY);
    expect(r.status).toBe(200);
    expect(r.body).toEqual(IDENTITY);
    expect((await request(app).get("/api/admin/server-identity").set("Cookie", adminCookie)).body).toEqual(IDENTITY);
    const info = await request(app).get("/api/server-info");
    expect(info.body.name).toBe("Riverside Café");
    expect(info.body.operator).toEqual({ name: "Riverside Café Ltd", contact: "hello@example.org" });
  });

  it("stores blank text as null, and a second save replaces the first", async () => {
    await put(IDENTITY);
    const r = await put({ name: "  ", operatorName: "", operatorContact: null });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: null, operatorName: null, operatorContact: null });
    const rows = await db.select().from(serverSettings).where(eq(serverSettings.key, "identity"));
    expect(rows.length).toBe(1);
  });

  it("rejects text that is too long, naming the field, and stores nothing", async () => {
    const r = await put({ ...IDENTITY, name: "x".repeat(61) });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Invalid server details");
    expect(r.body.errors.map((e: any) => e.path[0])).toEqual(["name"]);
    expect((await db.select().from(serverSettings)).length).toBe(0);
  });

  it("writes an audit entry that does not contain the contact", async () => {
    await put(IDENTITY);
    const logs = await db.select().from(adminActionLogs);
    expect(logs.length).toBe(1);
    expect(logs[0].action).toBe("update_server_identity");
    expect(logs[0].targetType).toBe("server_settings");
    expect(logs[0].details).toEqual({ name: "Riverside Café", operatorName: "Riverside Café Ltd", hasContact: true });
    expect(JSON.stringify(logs[0])).not.toContain("hello@example.org");
  });

  it("stamps the saving admin on the settings row", async () => {
    await put(IDENTITY);
    const [row] = await db.select().from(serverSettings).where(eq(serverSettings.key, "identity"));
    expect(row.updatedBy).toBe(adminId);
  });

  it("leaves the joining rule alone (the two settings are separate rows)", async () => {
    await request(app).put("/api/admin/join-policy").set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send({ rule: "code" });
    await put(IDENTITY);
    expect((await request(app).get("/api/join/policy")).body.rule).toBe("code");
    expect((await db.select().from(serverSettings)).length).toBe(2);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/adminServerIdentity.test.ts`
Expected: FAIL — the admin routes answer `404`.

- [ ] **Step 3: Add the routes**

In `server/adminRoutes.ts`, add directly after the line `import { getJoinPolicy, setJoinPolicy } from './joinPolicy';`:

```ts
import { getServerIdentity, setServerIdentity } from './serverInfo';
```

In the same file, add directly after the closing `});` of the `app.put('/api/admin/join-policy', ...)` handler (and before `const inviteRequestId = z.string().uuid();`):

```ts

  // ========== SERVER IDENTITY ==========

  // The name and operator that GET /api/server-info shows to people before they join.
  app.get('/api/admin/server-identity', requireAdmin, apiLimiter, async (_req, res) => {
    try {
      res.json(await getServerIdentity());
    } catch (error) {
      console.error('Get server identity error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to load the server details' });
    }
  });

  app.put('/api/admin/server-identity', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const identity = await setServerIdentity(req.body, admin.userId);
      // The contact is often an email address; keep it out of the audit trail.
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'update_server_identity',
        targetType: 'server_settings',
        targetId: SETTINGS_AUDIT_TARGET_ID,
        details: { name: identity.name, operatorName: identity.operatorName, hasContact: identity.operatorContact !== null },
        ipAddress: (req as any).hashedIp,
      });
      res.json(identity);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid server details', errors: error.issues });
      }
      console.error('Update server identity error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to save the server details' });
    }
  });
```

- [ ] **Step 4: Run the tests and type-check**

Run: `npx vitest run tests/integration/adminServerIdentity.test.ts tests/integration/adminJoinPolicy.test.ts && npm run check`
Expected: PASS (the new file has 9 tests); `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add server/adminRoutes.ts tests/integration/adminServerIdentity.test.ts
git commit -m "feat(server): admin endpoints for the server identity"
```

---

### Task 4: The "Server" block in the admin panel

**Files:**
- Create: `client/src/lib/serverIdentity.ts`, `client/src/components/admin/ServerIdentitySettings.tsx`
- Modify: `client/src/pages/admin.tsx` (import near line 16; the `joining` tab content near line 316)
- Test: `tests/unit/clientServerIdentity.test.ts`

**Interfaces:**
- Consumes (HTTP, Task 3): `GET` / `PUT /api/admin/server-identity`.
- Produces, from `@/lib/serverIdentity`: `IDENTITY_MAX`, `type ServerIdentityForm = { name: string; operatorName: string; operatorContact: string }`, `toServerIdentityForm(identity)`, `buildServerIdentity(form): { ok: true; identity } | { ok: false; message }`, `describeIdentitySaveError(errorMessage)`.
- testIDs: `input-server-name`, `input-operator-name`, `input-operator-contact`, `button-save-server`, `text-server-error`.

The repo has no component-test setup (`vitest.config.ts` includes `tests/**/*.test.ts` and has no DOM environment), so the text handling lives in a pure module and the component stays thin — the same split as `client/src/lib/joinPolicy.ts` and `JoiningSettings.tsx`.

- [ ] **Step 1: Write the failing unit test**

Create `tests/unit/clientServerIdentity.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import {
  IDENTITY_MAX,
  toServerIdentityForm,
  buildServerIdentity,
  describeIdentitySaveError,
} from "@/lib/serverIdentity";

describe("toServerIdentityForm", () => {
  it("turns nulls into empty text", () => {
    expect(toServerIdentityForm({ name: null, operatorName: null, operatorContact: null })).toEqual({
      name: "",
      operatorName: "",
      operatorContact: "",
    });
    expect(toServerIdentityForm({ name: "Riverside Café", operatorName: "R", operatorContact: "hello@example.org" }).name).toBe(
      "Riverside Café",
    );
  });
});

describe("buildServerIdentity", () => {
  it("trims and turns blank text into null", () => {
    expect(buildServerIdentity({ name: "  Riverside Café ", operatorName: "   ", operatorContact: "" })).toEqual({
      ok: true,
      identity: { name: "Riverside Café", operatorName: null, operatorContact: null },
    });
  });
  it("names the field that is too long", () => {
    expect(IDENTITY_MAX).toEqual({ name: 60, operatorName: 80, operatorContact: 200 });
    expect(buildServerIdentity({ name: "x".repeat(61), operatorName: "", operatorContact: "" })).toEqual({
      ok: false,
      message: "The server name can be at most 60 characters.",
    });
    expect(buildServerIdentity({ name: "", operatorName: "x".repeat(81), operatorContact: "" })).toEqual({
      ok: false,
      message: "The operator name can be at most 80 characters.",
    });
    expect(buildServerIdentity({ name: "", operatorName: "", operatorContact: "x".repeat(201) })).toEqual({
      ok: false,
      message: "The contact can be at most 200 characters.",
    });
  });
  it("accepts text exactly at the limit", () => {
    expect(buildServerIdentity({ name: "x".repeat(60), operatorName: "", operatorContact: "" }).ok).toBe(true);
  });
});

describe("describeIdentitySaveError", () => {
  it("explains each failure in plain words", () => {
    expect(describeIdentitySaveError("400: Invalid server details")).toBe(
      "The server did not accept these details. Check the lengths and try again.",
    );
    expect(describeIdentitySaveError("403: CSRF token mismatch")).toBe(
      "Your admin session has expired. Reload the page, sign in again and retry.",
    );
    expect(describeIdentitySaveError("Session expired. Please log in again.")).toBe(
      "Your admin session has expired. Reload the page, sign in again and retry.",
    );
    expect(describeIdentitySaveError("429: Too many requests")).toBe(
      "Too many changes in a short time. Wait a minute and try again.",
    );
    expect(describeIdentitySaveError(undefined)).toBe(
      "Could not save the server details. Check your connection and try again.",
    );
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/clientServerIdentity.test.ts`
Expected: FAIL — `@/lib/serverIdentity` cannot be resolved.

- [ ] **Step 3: Write the pure module**

Create `client/src/lib/serverIdentity.ts`:

```ts
// Server identity ("about this server") — the admin form's text handling.
// Pure; unit-tested in tests/unit/clientServerIdentity.test.ts.
//
// Types only from @shared/schema: a value import would drag Drizzle into the
// browser bundle, so the length limits are repeated here.
import type { ServerIdentity } from "@shared/schema";

export const IDENTITY_MAX = { name: 60, operatorName: 80, operatorContact: 200 } as const;

/** Form state is plain text; empty means "not set". */
export type ServerIdentityForm = { name: string; operatorName: string; operatorContact: string };

export const toServerIdentityForm = (identity: ServerIdentity): ServerIdentityForm => ({
  name: identity.name ?? "",
  operatorName: identity.operatorName ?? "",
  operatorContact: identity.operatorContact ?? "",
});

const FIELDS = ["name", "operatorName", "operatorContact"] as const;
const LABELS: Record<(typeof FIELDS)[number], string> = {
  name: "The server name",
  operatorName: "The operator name",
  operatorContact: "The contact",
};

const clean = (text: string): string | null => text.trim() || null;

/** The request body for PUT /api/admin/server-identity, or a message naming what is wrong. */
export function buildServerIdentity(
  form: ServerIdentityForm,
): { ok: true; identity: ServerIdentity } | { ok: false; message: string } {
  const identity: ServerIdentity = {
    name: clean(form.name),
    operatorName: clean(form.operatorName),
    operatorContact: clean(form.operatorContact),
  };
  for (const field of FIELDS) {
    if ((identity[field]?.length ?? 0) > IDENTITY_MAX[field]) {
      return { ok: false, message: `${LABELS[field]} can be at most ${IDENTITY_MAX[field]} characters.` };
    }
  }
  return { ok: true, identity };
}

/** Turns an apiRequest failure ("<status>: <message>") into what the admin should read. */
export function describeIdentitySaveError(errorMessage: string | undefined): string {
  const m = errorMessage ?? "";
  if (m.startsWith("400")) return "The server did not accept these details. Check the lengths and try again.";
  // apiRequest rewrites a 401 to "Session expired…" and a CSRF 403 to "…session may have expired…".
  if (m.startsWith("401") || m.startsWith("403") || /session (may have )?expired/i.test(m)) {
    return "Your admin session has expired. Reload the page, sign in again and retry.";
  }
  if (m.startsWith("429")) return "Too many changes in a short time. Wait a minute and try again.";
  return "Could not save the server details. Check your connection and try again.";
}
```

Run: `npx vitest run tests/unit/clientServerIdentity.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 4: Write the component**

Create `client/src/components/admin/ServerIdentitySettings.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { useToast } from '../ui/use-toast';
import { Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import {
  IDENTITY_MAX,
  buildServerIdentity,
  describeIdentitySaveError,
  toServerIdentityForm,
  type ServerIdentityForm,
} from '@/lib/serverIdentity';
import type { ServerIdentity } from '@shared/schema';

/** The "Server" block above the Joining form: what people see about this server before they join. */
export default function ServerIdentitySettings() {
  const [form, setForm] = useState<ServerIdentityForm | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();

  const load = useCallback(() => {
    setLoadFailed(false);
    fetch('/api/admin/server-identity', { credentials: 'include' })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((identity: ServerIdentity) => setForm(toServerIdentityForm(identity)))
      .catch(() => setLoadFailed(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  if (!form) {
    if (loadFailed) {
      return (
        <div className="flex flex-col items-center gap-3 py-6">
          <p className="text-sm text-destructive" role="alert">Could not load the server details.</p>
          <Button type="button" variant="outline" onClick={load}>Try again</Button>
        </div>
      );
    }
    return <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const set = (patch: Partial<ServerIdentityForm>) => { setError(''); setForm((prev) => (prev ? { ...prev, ...patch } : prev)); };

  const save = async () => {
    const built = buildServerIdentity(form);
    if (!built.ok) { setError(built.message); return; }
    setError('');
    try {
      setSaving(true);
      const res = await apiRequest('PUT', '/api/admin/server-identity', built.identity);
      setForm(toServerIdentityForm(await res.json()));
      toast({ title: 'Server details saved', description: 'People see them the next time they look this server up.' });
    } catch (e) {
      setError(describeIdentitySaveError(e instanceof Error ? e.message : undefined));
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <legend className="float-left w-full font-medium text-lg">Server</legend>
      <p className="text-[13px] leading-snug text-muted-foreground">
        Shown to people before they join this server from the app. Leave the name empty to show this server's address.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="server-name">Server name</Label>
        <Input id="server-name" value={form.name} maxLength={IDENTITY_MAX.name} onChange={(e) => set({ name: e.target.value })} data-testid="input-server-name" />
      </div>
      <div className="grid items-end gap-4 [grid-template-columns:repeat(auto-fit,minmax(11rem,1fr))]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="operator-name">Run by</Label>
          <Input id="operator-name" value={form.operatorName} maxLength={IDENTITY_MAX.operatorName} onChange={(e) => set({ operatorName: e.target.value })} data-testid="input-operator-name" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="operator-contact">Contact</Label>
          <Input id="operator-contact" value={form.operatorContact} maxLength={IDENTITY_MAX.operatorContact} onChange={(e) => set({ operatorContact: e.target.value })} aria-describedby="operator-contact-help" data-testid="input-operator-contact" />
        </div>
      </div>
      <p id="operator-contact-help" className="text-[13px] text-muted-foreground">
        The contact is public: anyone who looks this server up can read it.
      </p>

      {error && <p className="text-sm text-destructive" role="alert" data-testid="text-server-error">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={saving} data-testid="button-save-server">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save server details'}
        </Button>
      </div>
    </fieldset>
  );
}
```

- [ ] **Step 5: Show it above the Joining form**

In `client/src/pages/admin.tsx`, add directly after the line `import JoiningSettings from '../components/admin/JoiningSettings';`:

```tsx
import ServerIdentitySettings from '../components/admin/ServerIdentitySettings';
```

In the same file, replace:

```tsx
          <TabsContent value="joining">
            <Card className="p-6">
              <JoiningSettings />
            </Card>
          </TabsContent>
```

with:

```tsx
          <TabsContent value="joining">
            <Card className="p-6">
              <div className="flex flex-col gap-6">
                <ServerIdentitySettings />
                <JoiningSettings />
              </div>
            </Card>
          </TabsContent>
```

- [ ] **Step 6: Type-check, lint, build**

Run: `npm run check && npm run lint && npm run build`
Expected: `tsc` prints nothing; lint exits 0 (warnings allowed); the build ends with `dist/index.js` written.

- [ ] **Step 7: Look at it in the browser**

Start a local server (`npm run dev`), sign in to the admin panel at `http://localhost:5000<ADMIN_PANEL_PATH>` (create an admin with `npx tsx scripts/createAdmin.ts` if the dev database has none), open the **Joining** tab and check:

| Step | Expected |
|---|---|
| Open the tab | A "Server" block with three empty fields sits above "Who can join". |
| Type a name, an operator and a contact; **Save server details** | A toast "Server details saved". Reloading the page keeps the three values. |
| `curl -s http://localhost:5000/api/server-info` | `name` and `operator` show what was saved; `software` is `coffeeshop`; `apiVersion` is `1`. |
| Clear the name; save | `curl` shows `"name":"localhost"`. |
| Try to type more than 60 characters into the name | The field stops at 60. (The server-side limit is covered by `tests/integration/adminServerIdentity.test.ts`.) |

- [ ] **Step 8: Commit**

```bash
git add client/src/lib/serverIdentity.ts client/src/components/admin/ServerIdentitySettings.tsx client/src/pages/admin.tsx tests/unit/clientServerIdentity.test.ts
git commit -m "feat(web): Server block in the admin Joining tab (name, operator, contact)"
```

---

### Task 5: Knowledge base and full verification

**Files:**
- Modify: `docs/01_development/06_api_and_websocket.md`, `docs/04_database/02_schema_and_tables.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`, `README.md`, `CLAUDE.md`

- [ ] **Step 1: API reference**

In `docs/01_development/06_api_and_websocket.md`, in the `### Misc / System` table, add this row directly after the `/api/health` row:

```markdown
| `GET` | `/api/server-info` | "About this server". No auth, no CSRF, `Cache-Control: public, max-age=300`. See below. |
```

In the same file, add this block directly before the `### Trivia Duels` heading:

````markdown
**`GET /api/server-info` — about this server**

Lets an app tell a CoffeeShop server from any other website, and shows a newcomer who runs it before they join.

```ts
{
  software: 'coffeeshop',
  apiVersion: 1,
  name: string,
  operator: { name: string | null, contact: string | null },
  join: { rule, venueName, radiusMeters },   // same as GET /api/join/policy; never venue coordinates
  features: {
    pushProjectId: string | null,            // Firebase project id; null when push is not configured
    beanEarning: boolean,                    // true only when an attestation verifier is configured
    voiceNotes: boolean
  },
  links: { terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md' }
}
```

- `name`, `operator.name` and `operator.contact` come from the `server_settings` row `identity`, set in the admin panel's Joining tab ("Server" block). With nothing saved, `name` is the request's host name and the operator fields are `null`. All three are public.
- `features` reports configuration, not a promise: `pushProjectId` is the project `firebase-admin` was initialised with (`server/notificationService.ts#getPushProjectId`); `beanEarning` is `server/attestation.ts#isAttestationConfigured()`; `voiceNotes` is `server/entitlements.ts#VOICE_NOTES_AVAILABLE`.

**`apiVersion` policy.** `shared/constants.ts#API_VERSION` is the first formal version number this interface has had. It rises **only** when a change would break an app that is already installed — a removed or renamed field or endpoint, or a changed meaning. Adding an endpoint or an optional field does not raise it. An app that reads an `apiVersion` greater than the one it was built for must refuse to use that server rather than guess.
````

In the same file, add this block directly before the line that begins `` `GET /api/admin/users` rows include `joinedVia` ``:

```markdown
**Admin server identity** (`server/adminRoutes.ts`; `requireAdmin` + `apiLimiter`, the write also `csrfProtection`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/admin/server-identity` | `{ name, operatorName, operatorContact }`, each `string \| null`. |
| `PUT` | `/api/admin/server-identity` | Body: `shared/schema.ts#serverIdentitySchema` (name ≤ 60, operator name ≤ 80, contact ≤ 200 characters; blank is stored as `null`). Replaces the whole identity and applies immediately. `400 { message, errors }` on invalid input. Writes an `update_server_identity` audit row whose details hold the name, the operator name and `hasContact`, but not the contact itself. |

```

- [ ] **Step 2: Database reference**

In `docs/04_database/02_schema_and_tables.md`, in the `### \`server_settings\`` section, replace:

```markdown
| `key` | text, PK | `join_policy` is the only key today |
| `value` | jsonb | Validated by the key's Zod schema on every read and write (`shared/schema.ts#joinPolicySchema`) |
```

with:

```markdown
| `key` | text, PK | `join_policy` (who may sign up) or `identity` (the server's public name and operator) |
| `value` | jsonb | Validated by the key's Zod schema on every read and write (`shared/schema.ts#joinPolicySchema`, `#serverIdentitySchema`) |
```

and add this line directly after the line that begins `A missing \`join_policy\` row means`:

```markdown

A missing or unreadable `identity` row means "no name set": `GET /api/server-info` then shows the request's host name and no operator.
```

- [ ] **Step 3: Repo structure**

In `docs/01_development/02_repo_structure.md`:

Add directly after the line that begins `├── joinPolicy.ts`:

```
├── serverInfo.ts         # "About this server": stored identity (server_settings 'identity'), buildServerInfo, GET /api/server-info
```

Add directly after the line that begins `                           #   admin/JoiningSettings.tsx`:

```
                           #   admin/ServerIdentitySettings.tsx — "Server" block above the Joining form: name, operator, contact
```

Replace, in the `client/src/lib/` line, the text `joinPolicy (joining rule: fail-closed parsing, copy, location check, admin form)` with:

```
joinPolicy (joining rule: fail-closed parsing, copy, location check, admin form), serverIdentity (admin form for the server's name and operator)
```

- [ ] **Step 4: Roadmap**

In `docs/00_overview/04_roadmap.md`, add this section directly after the `### Joining rules (2026-12)` table (before the `---` that follows it):

```markdown

### Choose a server (2026-12)

Spec: `docs/superpowers/specs/2026-12-01-choose-a-server-design.md`. The official app lets the user pick the server it talks to, so anyone can run their own.

| Item | Status | Notes |
|------|--------|-------|
| "About this server" (server + web admin) | Done | `GET /api/server-info` (`software`, `apiVersion` 1, name, operator, public joining rule, feature flags); name and operator are set in the admin Joining tab's "Server" block (`server_settings` row `identity`). First formal API version number. |
| App reads its server from a store | Planned | `docs/superpowers/plans/2026-12-08-choose-a-server-2-mobile-store.md` |
| Choose / Confirm screens, share link, self-hosting guide | Planned | `docs/superpowers/plans/2026-12-08-choose-a-server-3-mobile-screens.md` |
```

- [ ] **Step 5: `README.md`**

In `README.md`, replace:

```markdown
The API is **not versioned yet and carries no stability promise** — expect changes while that is
being worked out.
```

with:

```markdown
`GET /api/server-info` says what a server is and carries an `apiVersion` number, which rises only
when a change would break an existing client. Apart from that number there is **no stability
promise yet** — expect additions while the interface settles.
```

- [ ] **Step 6: `CLAUDE.md`**

In `CLAUDE.md`, in the `### Server (\`/server\`)` list, add directly after the line that begins `- \`adminRoutes.ts\``:

```markdown
- `serverInfo.ts` - "about this server": stored identity (`server_settings` row `identity`), pure `buildServerInfo()`, and the public `GET /api/server-info`
```

In the same file, add this section directly before the `### Beans Economy (Phase 2a)` heading:

```markdown
### Server info and API version
- `GET /api/server-info` (public, `Cache-Control: public, max-age=300`) is how an app tells a CoffeeShop server from any other website: `{ software: 'coffeeshop', apiVersion, name, operator, join, features, links }`. `server/serverInfo.ts#buildServerInfo` is the whole shape, pure.
- `shared/constants.ts#API_VERSION` (currently `1`) rises **only** when a change would break an installed app. Additive changes do not raise it. The mobile app mirrors the value in `mobile/src/types/constants.ts` (see the `@shared/*` gotcha).
- The name and operator live in the `server_settings` row `identity` (`shared/schema.ts#serverIdentitySchema`; all three fields optional, blank stored as `null`), edited in the admin Joining tab's "Server" block via `PUT /api/admin/server-identity`. With no row the name is the request's host name. Everything in it is public; the audit row leaves the contact out.
- `features` is read from the modules that own each thing: `notificationService#getPushProjectId()`, `attestation#isAttestationConfigured()` (false for the stub, so a dev server reports `beanEarning: false`), `entitlements#VOICE_NOTES_AVAILABLE`. `join` is `toPublicJoinPolicy()`: venue coordinates never appear.

```

- [ ] **Step 7: Full verification**

```bash
npm run check && npm run lint && npm run build && npm test
```

Expected: every command exits 0; the Vitest summary shows no failed files.

- [ ] **Step 8: Commit**

```bash
git add docs/01_development/06_api_and_websocket.md docs/04_database/02_schema_and_tables.md docs/01_development/02_repo_structure.md docs/00_overview/04_roadmap.md README.md CLAUDE.md
git commit -m "docs(server-info): API reference, apiVersion policy and knowledge base"
```

---

## Deploy note

This plan changes no table and needs no `db:push`: the identity is a new row in the existing `server_settings` table, written the first time an admin saves the "Server" block. Until then every server answers with its host name and no operator.

Deploy it to the official server **before** releasing an app build that contains Plans 2 and 3. An app with those plans checks `GET /api/server-info` whenever someone types an address, including the official one, and reports "No CoffeeShop server was found at that address" for a server that does not have the endpoint yet.
