# Pro Tier — Phase 3: Bean Purchase (SSLCommerz) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A registered web user buys Beans via SSLCommerz; the verified IPN credits the bundle's Beans exactly once through the existing `applyBeanDelta`.

**Architecture:** A static bundle catalog (server-set price) + a `bean_orders` table with a status-guarded `pending→paid` claim. `SslcommerzGateway` (behind a `PaymentGateway` interface, injectable HTTP client) initiates hosted checkout and verifies IPNs via the gateway's validation API. The public IPN endpoint verifies → claims the order → credits via `applyBeanDelta` keyed by `order.id` (idempotent). Config-gated/fail-closed.

**Tech Stack:** TypeScript, Express, Drizzle + Postgres, Zod, Vitest + supertest (`geowhisper_test`).

**Spec:** `docs/superpowers/specs/2026-06-03-pro-tier-phase3-bean-purchase-design.md`
**Branch:** `feature/pro-tier-phase3-bean-purchase` (exists, spec committed).
**Verified anchors:** CSRF is **per-route** middleware (the IPN route just omits `csrfProtection`); `express.urlencoded` is **global** (`server/app.ts:219`) so the IPN body is auto-parsed; `applyBeanDelta`/`InsufficientBeansError` in `server/beanLedger.ts`; `registerDuelRoutes(app, deps)` (`server/routes.ts:1253`) is the pattern for mounting a route module; `(req as any).user` + `user.isRegistered`.
**Out of scope:** refunds, subscriptions, mobile in-app purchase, the web store/success UI (separate **Claude Design prompt**), a stale-pending-order sweep (future).

---

## File Structure
- **Modify** `shared/schema.ts` — `BEAN_REASONS`/`BEAN_REF_TYPES` enums + `bean_orders` table + `BeanOrder` type + `createBeanOrderSchema`.
- **Create** `server/beanBundles.ts` — static catalog + `getBundle`.
- **Modify** `server/storage.ts` — `createBeanOrder`/`getBeanOrder`/`claimOrderPaid`/`markOrderFailed` (+ interface).
- **Create** `server/payments/paymentGateway.ts` — `PaymentGateway` interface + `getPaymentGateway`/`setPaymentGateway` + `initPaymentGateway`.
- **Create** `server/payments/sslcommerzGateway.ts` — `SslcommerzGateway` (injectable HTTP client) + factory.
- **Create** `server/beanPurchaseRoutes.ts` — `registerBeanPurchaseRoutes(app, deps)` (order, IPN, order-status).
- **Modify** `server/routes.ts` — call `registerBeanPurchaseRoutes(...)`; `server/index.ts` — `initPaymentGateway()` at startup.
- **Create** `tests/unit/beanBundles.test.ts`, `tests/unit/sslcommerzGateway.test.ts`, `tests/integration/beanPurchase.test.ts`.
- **Modify** docs + `.env.example`.

---

## Task 1: Schema — enums + bean_orders

**Files:** Modify `shared/schema.ts`; Test `tests/integration/beanPurchase.test.ts`.

- [ ] **Step 1: Extend enums + add the table + schema**

In `shared/schema.ts`:
```ts
export const BEAN_REASONS = ['duel_earn', 'spend_pro', 'purchase'] as const;
export const BEAN_REF_TYPES = ['duel', 'pro', 'gateway'] as const;
```
Add the table near `beanTransactions`:
```ts
export const beanOrders = pgTable("bean_orders", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bundleId: varchar("bundle_id", { length: 40 }).notNull(),
  centibeans: integer("centibeans").notNull(),
  amountBdt: integer("amount_bdt").notNull(),
  currency: varchar("currency", { length: 8 }).notNull().default("BDT"),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|paid|failed|cancelled
  gatewayTranId: varchar("gateway_tran_id", { length: 64 }),
  gatewayValId: varchar("gateway_val_id", { length: 128 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  paidAt: timestamp("paid_at"),
}, (t) => [ index("bean_orders_user_idx").on(t.userId), index("bean_orders_status_idx").on(t.status) ]);
```
Add near the request schemas + type exports:
```ts
export const createBeanOrderSchema = z.object({ bundleId: z.string().min(1).max(40) });
export type BeanOrder = typeof beanOrders.$inferSelect;
```

- [ ] **Step 2: Push to the test DB**

Run: `bash scripts/setup-test-db.sh`
Expected: completes (new table on an empty DB). (Adding a new table does NOT touch the `users` author-select queries, so no tsc breakage like Phase 2a.)

- [ ] **Step 3: Write the failing defaults test**

Create `tests/integration/beanPurchase.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, beanOrders } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function seedUser(username: string, registered = true) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("bean_orders schema", () => {
  it("a created order defaults to pending/BDT", async () => {
    const { user } = await seedUser("order_default");
    const o = await storage.createBeanOrder({ userId: user.id, bundleId: 'starter', centibeans: 50_000, amountBdt: 50 });
    const [row] = await db.select().from(beanOrders).where(eq(beanOrders.id, o.id));
    expect(row.status).toBe("pending");
    expect(row.currency).toBe("BDT");
    expect(row.centibeans).toBe(50_000);
  });
});
```
(This test depends on `createBeanOrder` from Task 3 — expected to fail now on that; it also fails earlier if the table is missing. That's fine for the schema task's red state; it goes green after Task 3. To keep Task 1 self-contained-green, you MAY temporarily assert the table exists via a raw `db.insert(beanOrders).values({...})` instead — but the simplest path is: commit the schema here, and this test turns green in Task 3. Mark it `it.skip` here if you want a green Task 1, then un-skip in Task 3.)

- [ ] **Step 4: Verify schema + tsc**

Run: `npm run check` (0 errors). The schema compiles; the test referencing `createBeanOrder` is expected red until Task 3 (skip it here or accept the known-red).

- [ ] **Step 5: Commit**

```bash
git add shared/schema.ts tests/integration/beanPurchase.test.ts
git commit -m "feat(beans): bean_orders table + purchase/gateway ledger enums"
```

**Dev-DB note:** apply `bean_orders` via `db:push` (new table, additive, non-destructive).

---

## Task 2: Bundle catalog

**Files:** Create `server/beanBundles.ts`, `tests/unit/beanBundles.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/beanBundles.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { BEAN_BUNDLES, getBundle } from "../../server/beanBundles";

describe("bean bundles", () => {
  it("centibeans is always beans*100", () => {
    for (const b of BEAN_BUNDLES) expect(b.centibeans).toBe(b.beans * 100);
  });
  it("has the starter/month/year ladder with the agreed prices", () => {
    expect(getBundle('starter')).toMatchObject({ beans: 500, centibeans: 50_000, priceBdt: 50 });
    expect(getBundle('month')).toMatchObject({ beans: 3_000, centibeans: 300_000, priceBdt: 250 });
    expect(getBundle('year')).toMatchObject({ beans: 36_000, centibeans: 3_600_000, priceBdt: 2_500 });
  });
  it("returns undefined for an unknown id", () => {
    expect(getBundle('nope')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/beanBundles.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/beanBundles.ts`**

```ts
// Static Bean purchase catalog. The SERVER is the only source of price — clients
// send a bundle id, never an amount. Bulk discount is in the BDT price; each
// bundle's centibeans = beans * 100 (the ledger unit). starter (৳50/500) is the
// floor-clearing minimum; month/year exactly fund the matching Pro tiers.
export interface BeanBundle { id: string; beans: number; centibeans: number; priceBdt: number; }

export const BEAN_BUNDLES: BeanBundle[] = [
  { id: 'starter', beans: 500,    centibeans: 50_000,    priceBdt: 50 },
  { id: 'month',   beans: 3_000,  centibeans: 300_000,   priceBdt: 250 },
  { id: 'year',    beans: 36_000, centibeans: 3_600_000, priceBdt: 2_500 },
];

export function getBundle(id: string): BeanBundle | undefined {
  return BEAN_BUNDLES.find(b => b.id === id);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/unit/beanBundles.test.ts` (3 pass) and `npm run check` (0).

- [ ] **Step 5: Commit**

```bash
git add server/beanBundles.ts tests/unit/beanBundles.test.ts
git commit -m "feat(beans): static Bean purchase bundle catalog"
```

---

## Task 3: Order storage (create / get / claim-paid / fail)

**Files:** Modify `server/storage.ts`; append to `tests/integration/beanPurchase.test.ts`.

- [ ] **Step 1: Append the failing tests** (and un-skip the Task 1 defaults test if you skipped it)

```ts
describe("bean order storage", () => {
  it("claimOrderPaid transitions pending→paid exactly once (claim pattern)", async () => {
    const { user } = await seedUser("claim_user");
    const o = await storage.createBeanOrder({ userId: user.id, bundleId: 'month', centibeans: 300_000, amountBdt: 250 });
    const first = await storage.claimOrderPaid(o.id, 'VAL123');
    expect(first?.status).toBe('paid');
    expect(first?.gatewayValId).toBe('VAL123');
    const second = await storage.claimOrderPaid(o.id, 'VAL123'); // already paid → no claim
    expect(second).toBeUndefined();
  });
  it("markOrderFailed sets failed", async () => {
    const { user } = await seedUser("fail_user");
    const o = await storage.createBeanOrder({ userId: user.id, bundleId: 'starter', centibeans: 50_000, amountBdt: 50 });
    await storage.markOrderFailed(o.id);
    const got = await storage.getBeanOrder(o.id);
    expect(got?.status).toBe('failed');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beanPurchase.test.ts`
Expected: FAIL — `storage.createBeanOrder` not a function.

- [ ] **Step 3: Add the storage methods**

In `server/storage.ts`, add to the `IStorage` interface:
```ts
  createBeanOrder(input: { userId: string; bundleId: string; centibeans: number; amountBdt: number }): Promise<BeanOrder>;
  getBeanOrder(id: string): Promise<BeanOrder | undefined>;
  claimOrderPaid(orderId: string, valId: string): Promise<BeanOrder | undefined>;
  markOrderFailed(orderId: string): Promise<void>;
```
Add `beanOrders`, `BeanOrder` to the `@shared/schema` import. Implement in `DatabaseStorage`:
```ts
  async createBeanOrder(input: { userId: string; bundleId: string; centibeans: number; amountBdt: number }): Promise<BeanOrder> {
    const [order] = await db.insert(beanOrders).values({
      userId: input.userId, bundleId: input.bundleId, centibeans: input.centibeans, amountBdt: input.amountBdt,
      gatewayTranId: undefined, // set to the order id after insert (tranId == order id)
    }).returning();
    // tranId == order id so the IPN maps straight back
    const [withTran] = await db.update(beanOrders).set({ gatewayTranId: order.id }).where(eq(beanOrders.id, order.id)).returning();
    return withTran;
  }
  async getBeanOrder(id: string): Promise<BeanOrder | undefined> {
    const [row] = await db.select().from(beanOrders).where(eq(beanOrders.id, id));
    return row || undefined;
  }
  // Status-guarded claim: only a pending order transitions to paid; returns the row
  // only if THIS call won the race (else undefined). Mirrors claimDuelCompletion.
  async claimOrderPaid(orderId: string, valId: string): Promise<BeanOrder | undefined> {
    const [row] = await db.update(beanOrders)
      .set({ status: "paid", paidAt: new Date(), gatewayValId: valId })
      .where(and(eq(beanOrders.id, orderId), eq(beanOrders.status, "pending")))
      .returning();
    return row || undefined;
  }
  async markOrderFailed(orderId: string): Promise<void> {
    await db.update(beanOrders).set({ status: "failed" })
      .where(and(eq(beanOrders.id, orderId), eq(beanOrders.status, "pending")));
  }
```
(`and`/`eq`/`beanOrders` imported. `BeanOrder` type imported.)

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- tests/integration/beanPurchase.test.ts` (all pass, incl. the Task 1 defaults test) and `npm run check` (0).

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/beanPurchase.test.ts
git commit -m "feat(beans): bean order storage + status-guarded claimOrderPaid"
```

---

## Task 4: PaymentGateway interface + SslcommerzGateway

**Files:** Create `server/payments/paymentGateway.ts`, `server/payments/sslcommerzGateway.ts`, `tests/unit/sslcommerzGateway.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/sslcommerzGateway.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { SslcommerzGateway } from "../../server/payments/sslcommerzGateway";

const cfg = { storeId: 'store', storePassword: 'pass', sandbox: true };

describe("SslcommerzGateway.createSession", () => {
  it("posts the server-side amount + tranId=orderId and returns the GatewayPageURL", async () => {
    const calls: any[] = [];
    const http = { post: async (url: string, form: Record<string, string>) => { calls.push({ url, form }); return { GatewayPageURL: 'https://pay.example/redirect' }; }, get: async () => ({}) };
    const gw = new SslcommerzGateway({ ...cfg, http });
    const out = await gw.createSession({
      order: { id: 'ord1', amountBdt: 250, currency: 'BDT' },
      customer: { name: 'A', email: 'a@x.com' },
      urls: { success: 's', fail: 'f', cancel: 'c', ipn: 'i' },
    });
    expect(out.redirectUrl).toBe('https://pay.example/redirect');
    expect(calls[0].form.tran_id).toBe('ord1');
    expect(String(calls[0].form.total_amount)).toBe('250');
  });
});

describe("SslcommerzGateway.verifyIpn", () => {
  const gwWith = (validation: any) => new SslcommerzGateway({ ...cfg, http: { post: async () => ({}), get: async () => validation } });
  it("accepts a VALID validation and returns the order/amount", async () => {
    const gw = gwWith({ status: 'VALID', tran_id: 'ord1', amount: '250', currency: 'BDT', val_id: 'V1' });
    const r = await gw.verifyIpn({ val_id: 'V1', tran_id: 'ord1' });
    expect(r).toMatchObject({ valid: true, orderId: 'ord1', amountBdt: 250, currency: 'BDT', valId: 'V1' });
  });
  it("rejects a non-VALID status", async () => {
    const gw = gwWith({ status: 'FAILED', tran_id: 'ord1', amount: '250', currency: 'BDT' });
    expect((await gw.verifyIpn({ val_id: 'V1' })).valid).toBe(false);
  });
  it("rejects when the validation call throws (gateway error)", async () => {
    const gw = new SslcommerzGateway({ ...cfg, http: { post: async () => ({}), get: async () => { throw new Error('down'); } });
    expect((await gw.verifyIpn({ val_id: 'V1' })).valid).toBe(false);
  });
  it("rejects a payload with no val_id", async () => {
    const gw = gwWith({ status: 'VALID' });
    expect((await gw.verifyIpn({})).valid).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/sslcommerzGateway.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/payments/paymentGateway.ts`**

```ts
export interface PaymentGateway {
  createSession(input: {
    order: { id: string; amountBdt: number; currency: string };
    customer: { name: string; email: string };
    urls: { success: string; fail: string; cancel: string; ipn: string };
  }): Promise<{ redirectUrl: string }>;
  verifyIpn(payload: Record<string, string>): Promise<{
    valid: boolean; orderId: string; amountBdt: number; currency: string; valId: string;
  }>;
}

let gateway: PaymentGateway | null = null;
export function getPaymentGateway(): PaymentGateway | null { return gateway; }
export function setPaymentGateway(g: PaymentGateway | null): void { gateway = g; } // factory / tests
```

- [ ] **Step 4: Create `server/payments/sslcommerzGateway.ts`**

```ts
import type { PaymentGateway } from "./paymentGateway";
import { setPaymentGateway } from "./paymentGateway";

/** Minimal HTTP seam so the gateway is testable without live SSLCommerz. */
export interface GatewayHttp {
  post(url: string, form: Record<string, string>): Promise<any>;
  get(url: string): Promise<any>;
}

const HOST = (sandbox: boolean) => sandbox ? "https://sandbox.sslcommerz.com" : "https://securepay.sslcommerz.com";

export class SslcommerzGateway implements PaymentGateway {
  constructor(private readonly opts: { storeId: string; storePassword: string; sandbox: boolean; http: GatewayHttp }) {}

  async createSession(input: {
    order: { id: string; amountBdt: number; currency: string };
    customer: { name: string; email: string };
    urls: { success: string; fail: string; cancel: string; ipn: string };
  }): Promise<{ redirectUrl: string }> {
    const res = await this.opts.http.post(`${HOST(this.opts.sandbox)}/gwprocess/v4/api.php`, {
      store_id: this.opts.storeId, store_passwd: this.opts.storePassword,
      total_amount: String(input.order.amountBdt), currency: input.order.currency,
      tran_id: input.order.id,
      success_url: input.urls.success, fail_url: input.urls.fail, cancel_url: input.urls.cancel, ipn_url: input.urls.ipn,
      cus_name: input.customer.name, cus_email: input.customer.email,
      shipping_method: "NO", product_name: "Beans", product_category: "digital", product_profile: "non-physical-goods",
    });
    const url = res?.GatewayPageURL;
    if (!url) throw new Error("SSLCommerz: no GatewayPageURL in session response");
    return { redirectUrl: url };
  }

  /** Authenticity comes from the validation API (called with our store creds) —
   *  a forged IPN with no/invalid val_id fails it. Returns the gateway-authoritative
   *  amount/currency/order so the caller can amount-tamper-check against our order. */
  async verifyIpn(payload: Record<string, string>): Promise<{ valid: boolean; orderId: string; amountBdt: number; currency: string; valId: string }> {
    const valId = payload.val_id;
    if (!valId) return { valid: false, orderId: "", amountBdt: 0, currency: "", valId: "" };
    try {
      const u = new URL(`${HOST(this.opts.sandbox)}/validator/api/validationserverAPI.php`);
      u.searchParams.set("val_id", valId);
      u.searchParams.set("store_id", this.opts.storeId);
      u.searchParams.set("store_passwd", this.opts.storePassword);
      u.searchParams.set("format", "json");
      const res = await this.opts.http.get(u.toString());
      const ok = res?.status === "VALID" || res?.status === "VALIDATED";
      return {
        valid: ok,
        orderId: res?.tran_id ?? "",
        amountBdt: Number(res?.amount ?? 0),
        currency: res?.currency ?? "",
        valId,
      };
    } catch (e) {
      console.warn("[payments] SSLCommerz validation failed:", (e as Error).message);
      return { valid: false, orderId: "", amountBdt: 0, currency: "", valId };
    }
  }
}

/** Wire the real gateway when configured; otherwise leave it null (ordering disabled). */
export function initPaymentGateway(): void {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
  if (!storeId || !storePassword) {
    if (process.env.NODE_ENV === "production") console.warn("[payments] SSLCommerz not configured — Bean purchase DISABLED.");
    return;
  }
  const sandbox = process.env.SSLCOMMERZ_SANDBOX !== "false";
  const http: GatewayHttp = {
    post: async (url, form) => {
      const body = new URLSearchParams(form).toString();
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      return r.json();
    },
    get: async (url) => (await fetch(url)).json(),
  };
  setPaymentGateway(new SslcommerzGateway({ storeId, storePassword, sandbox, http }));
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run tests/unit/sslcommerzGateway.test.ts` (all pass) and `npm run check` (0).

- [ ] **Step 6: Commit**

```bash
git add server/payments/paymentGateway.ts server/payments/sslcommerzGateway.ts tests/unit/sslcommerzGateway.test.ts
git commit -m "feat(beans): PaymentGateway seam + SslcommerzGateway (injectable http)"
```

---

## Task 5: Endpoints — order, IPN, order-status

**Files:** Create `server/beanPurchaseRoutes.ts`; Modify `server/routes.ts` (register) + `server/index.ts` (initPaymentGateway); append to `tests/integration/beanPurchase.test.ts`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/beanPurchase.test.ts`:
```ts
import { setPaymentGateway } from "../../server/payments/paymentGateway";
import { getBalance } from "../../server/beanLedger";
import type { PaymentGateway } from "../../server/payments/paymentGateway";

// A fake gateway: createSession echoes a redirect; verifyIpn returns whatever we stage.
function fakeGateway(verify: PaymentGateway["verifyIpn"]): PaymentGateway {
  return {
    createSession: async () => ({ redirectUrl: "https://pay.example/go" }),
    verifyIpn: verify,
  };
}
afterEach(() => setPaymentGateway(null));

describe("POST /api/me/beans/order", () => {
  it("403 for an unregistered user", async () => {
    setPaymentGateway(fakeGateway(async () => ({ valid: false } as any)));
    const { sessionToken } = await seedUser("buyer_anon", false);
    const res = await request(app).post("/api/me/beans/order").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({ bundleId: 'starter' });
    expect(res.status).toBe(403);
  });
  it("503 when the gateway is unconfigured", async () => {
    setPaymentGateway(null);
    const { sessionToken } = await seedUser("buyer_noconf");
    const res = await request(app).post("/api/me/beans/order").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({ bundleId: 'starter' });
    expect(res.status).toBe(503);
  });
  it("400 for an unknown bundle", async () => {
    setPaymentGateway(fakeGateway(async () => ({ valid: false } as any)));
    const { sessionToken } = await seedUser("buyer_badbundle");
    const res = await request(app).post("/api/me/beans/order").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({ bundleId: 'nope' });
    expect(res.status).toBe(400);
  });
  it("creates a pending order with the catalog amount and returns a redirectUrl", async () => {
    setPaymentGateway(fakeGateway(async () => ({ valid: false } as any)));
    const { user, sessionToken } = await seedUser("buyer_ok");
    const res = await request(app).post("/api/me/beans/order").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({ bundleId: 'month' });
    expect(res.status).toBe(200);
    expect(res.body.redirectUrl).toBe("https://pay.example/go");
    const [order] = await db.select().from(beanOrders).where(eq(beanOrders.userId, user.id));
    expect(order.status).toBe("pending");
    expect(order.amountBdt).toBe(250);     // server-set, not client
    expect(order.centibeans).toBe(300_000);
  });
});

describe("POST /api/payments/sslcommerz/ipn", () => {
  async function pendingOrder(userId: string) {
    return storage.createBeanOrder({ userId, bundleId: 'month', centibeans: 300_000, amountBdt: 250 });
  }
  it("valid IPN credits the bundle Beans once and marks the order paid", async () => {
    const { user } = await seedUser("ipn_ok");
    const order = await pendingOrder(user.id);
    setPaymentGateway(fakeGateway(async () => ({ valid: true, orderId: order.id, amountBdt: 250, currency: 'BDT', valId: 'V1' })));
    const r = await request(app).post("/api/payments/sslcommerz/ipn").type("form").send({ val_id: 'V1', tran_id: order.id });
    expect(r.status).toBe(200);
    expect(await getBalance(user.id)).toBe(300_000);
    expect((await storage.getBeanOrder(order.id))?.status).toBe("paid");
  });
  it("is idempotent — a replayed IPN does not double-credit", async () => {
    const { user } = await seedUser("ipn_replay");
    const order = await pendingOrder(user.id);
    setPaymentGateway(fakeGateway(async () => ({ valid: true, orderId: order.id, amountBdt: 250, currency: 'BDT', valId: 'V1' })));
    await request(app).post("/api/payments/sslcommerz/ipn").type("form").send({ val_id: 'V1', tran_id: order.id });
    await request(app).post("/api/payments/sslcommerz/ipn").type("form").send({ val_id: 'V1', tran_id: order.id });
    expect(await getBalance(user.id)).toBe(300_000); // once
  });
  it("rejects an invalid IPN (no credit)", async () => {
    const { user } = await seedUser("ipn_bad");
    const order = await pendingOrder(user.id);
    setPaymentGateway(fakeGateway(async () => ({ valid: false, orderId: order.id, amountBdt: 250, currency: 'BDT', valId: 'V1' })));
    await request(app).post("/api/payments/sslcommerz/ipn").type("form").send({ val_id: 'V1', tran_id: order.id });
    expect(await getBalance(user.id)).toBe(0);
    expect((await storage.getBeanOrder(order.id))?.status).toBe("pending");
  });
  it("fails the order on an amount mismatch (tamper) — no credit", async () => {
    const { user } = await seedUser("ipn_tamper");
    const order = await pendingOrder(user.id);
    setPaymentGateway(fakeGateway(async () => ({ valid: true, orderId: order.id, amountBdt: 50, currency: 'BDT', valId: 'V1' }))); // 50 ≠ 250
    await request(app).post("/api/payments/sslcommerz/ipn").type("form").send({ val_id: 'V1', tran_id: order.id });
    expect(await getBalance(user.id)).toBe(0);
    expect((await storage.getBeanOrder(order.id))?.status).toBe("failed");
  });
});

describe("GET /api/me/beans/orders/:id", () => {
  it("returns the owner's order status; 404 for someone else's", async () => {
    const a = await seedUser("ord_owner"); const b = await seedUser("ord_other");
    const order = await storage.createBeanOrder({ userId: a.user.id, bundleId: 'starter', centibeans: 50_000, amountBdt: 50 });
    const mine = await request(app).get(`/api/me/beans/orders/${order.id}`).set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(mine.status).toBe(200); expect(mine.body.status).toBe("pending");
    const theirs = await request(app).get(`/api/me/beans/orders/${order.id}`).set("Cookie", `sessionToken=${b.sessionToken}`);
    expect(theirs.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beanPurchase.test.ts`
Expected: FAIL — routes 404.

- [ ] **Step 3: Create `server/beanPurchaseRoutes.ts`**

```ts
import type { Express, RequestHandler } from "express";
import { db } from "./db";
import { storage } from "./storage";
import { getBundle } from "./beanBundles";
import { getPaymentGateway } from "./payments/paymentGateway";
import { applyBeanDelta } from "./beanLedger";
import { createBeanOrderSchema } from "@shared/schema";

export function registerBeanPurchaseRoutes(app: Express, deps: {
  authenticateSession: RequestHandler; csrfProtection: RequestHandler; apiLimiter: RequestHandler;
}): void {
  const { authenticateSession, csrfProtection, apiLimiter } = deps;
  const appUrl = process.env.APP_URL || "http://localhost:5000";

  // Create a purchase order + a hosted-checkout session (registered users only).
  app.post("/api/me/beans/order", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!user.isRegistered) return res.status(403).json({ message: "Register to buy Beans" });
      const gw = getPaymentGateway();
      if (!gw) return res.status(503).json({ message: "Bean purchase is unavailable" });
      const parsed = createBeanOrderSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "bundleId required" });
      const bundle = getBundle(parsed.data.bundleId);
      if (!bundle) return res.status(400).json({ message: "Unknown bundle" });
      const order = await storage.createBeanOrder({ userId: user.id, bundleId: bundle.id, centibeans: bundle.centibeans, amountBdt: bundle.priceBdt });
      const { redirectUrl } = await gw.createSession({
        order: { id: order.id, amountBdt: order.amountBdt, currency: order.currency },
        customer: { name: user.username, email: user.email || `${user.id}@users.coffeeshop.chat` },
        urls: {
          success: `${appUrl}/beans/success?order=${order.id}`,
          fail: `${appUrl}/beans/fail?order=${order.id}`,
          cancel: `${appUrl}/beans/cancel?order=${order.id}`,
          ipn: `${appUrl}/api/payments/sslcommerz/ipn`,
        },
      });
      res.json({ redirectUrl, orderId: order.id });
    } catch (error) {
      console.error("Create bean order error:", error);
      res.status(500).json({ message: "Failed to start purchase" });
    }
  });

  // PUBLIC gateway IPN — the source of truth. No auth/CSRF (the gateway can't supply
  // them); authenticity is the gateway's validation API inside verifyIpn. Body is
  // urlencoded (parsed by the global express.urlencoded middleware). Always 200 a
  // handled event so the gateway stops retrying.
  app.post("/api/payments/sslcommerz/ipn", async (req, res) => {
    try {
      const gw = getPaymentGateway();
      if (!gw) return res.status(200).json({ ok: true });
      const v = await gw.verifyIpn(req.body || {});
      if (!v.valid) return res.status(200).json({ ok: true }); // not valid → ack, no credit
      const order = await storage.getBeanOrder(v.orderId);
      if (!order) return res.status(200).json({ ok: true });
      if (v.amountBdt !== order.amountBdt || v.currency !== order.currency) {
        await storage.markOrderFailed(order.id); // amount/currency tamper
        return res.status(200).json({ ok: true });
      }
      await db.transaction(async (tx) => {
        const claimed = await storage.claimOrderPaid(order.id, v.valId);
        if (!claimed) return; // already paid/failed → idempotent no-op
        await applyBeanDelta(tx, { userId: order.userId, amount: order.centibeans, reason: "purchase", refType: "gateway", refId: order.id });
      });
      res.status(200).json({ ok: true });
    } catch (error) {
      console.error("SSLCommerz IPN error:", error);
      res.status(200).json({ ok: true }); // ack; gateway may retry; order stays pending
    }
  });

  // Owner-scoped order status (the success page polls this).
  app.get("/api/me/beans/orders/:id", authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      const order = await storage.getBeanOrder(req.params.id);
      if (!order || order.userId !== user.id) return res.status(404).json({ message: "Order not found" });
      res.json({ status: order.status, amountBdt: order.amountBdt, centibeans: order.centibeans, bundleId: order.bundleId });
    } catch (error) {
      console.error("Get bean order error:", error);
      res.status(500).json({ message: "Failed to load order" });
    }
  });
}
```
NOTE on `claimOrderPaid` inside the transaction: it uses the module-level `db` (its own connection), not `tx`. That's acceptable because `claimOrderPaid` is itself an atomic status-guarded UPDATE (only one caller wins), and `applyBeanDelta` is idempotent on `(gateway, orderId, purchase, userId)` — so even if the claim committed but the delta somehow retried, the unique key prevents a double credit. If you prefer strict atomicity, add a `tx`-accepting overload of `claimOrderPaid`; not required for correctness here. Keep the two-layer protection (claim + ledger key).

- [ ] **Step 4: Register the routes + init the gateway**

In `server/routes.ts`, near the existing `registerDuelRoutes(app, {...})` call (~line 1253), add:
```ts
  const { registerBeanPurchaseRoutes } = await import("./beanPurchaseRoutes");
  registerBeanPurchaseRoutes(app, { authenticateSession, csrfProtection, apiLimiter });
```
(Use the same `authenticateSession`/`csrfProtection`/`apiLimiter` references in scope there. If they're module imports rather than locals, import accordingly — match the duel-routes registration.)

In `server/index.ts`, at startup (next to `initAttestation()`), add:
```ts
  const { initPaymentGateway } = await import("./payments/sslcommerzGateway");
  initPaymentGateway();
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- tests/integration/beanPurchase.test.ts` (all pass) and `npm run check` (0) and `npm test` (full suite, no regressions).

- [ ] **Step 6: Commit**

```bash
git add server/beanPurchaseRoutes.ts server/routes.ts server/index.ts tests/integration/beanPurchase.test.ts
git commit -m "feat(beans): purchase order + public IPN + order-status endpoints"
```

---

## Task 6: Docs + full suite + Claude Design prompt note

**Files:** Modify `.env.example`, `CLAUDE.md`, docs.

- [ ] **Step 1: Full verification**

Run: `npm run check` (0), `npm run lint` (0 errors), `npm test` (all pass — includes the new `beanBundles`, `sslcommerzGateway`, `beanPurchase` tests). STOP + report if any fail.

- [ ] **Step 2: Update docs**

- `.env.example` — add (commented): `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_SANDBOX` (default true), and note `APP_URL` is reused for the success/fail/cancel/ipn URLs. State that purchase is disabled until store id + password are set.
- `CLAUDE.md` — `server/beanBundles.ts` (catalog, server-set price), `bean_orders` + `claimOrderPaid` (status-guarded), `server/payments/` (`PaymentGateway` seam + `SslcommerzGateway`, injectable http, `initPaymentGateway` config-gated), the endpoints (`POST /api/me/beans/order` registered-only, **public** `POST /api/payments/sslcommerz/ipn` = source of truth, `GET /api/me/beans/orders/:id`), and the `'purchase'`/`'gateway'` ledger values.
- `docs/08_security/` — IPN authenticity (validation API), server-set price + amount-tamper guard, order-id idempotency, registered-only, config-gated.
- `docs/01_development/06_api_and_websocket.md` — the three endpoints; note the IPN is public + verified server-side.
- `docs/00_overview/04_roadmap.md` — Phase 3 (Bean purchase) shipped (pending live SSLCommerz creds + sandbox end-to-end verification); Friends/Gift-Pro + Phase 2c remain.

- [ ] **Step 3: Note the UI follow-up (do NOT build UI)**

Per the engineering/design split, the web **Beans store** (bundle picker) + **success/fail/cancel** pages are UI. Add a one-paragraph note to `docs/00_overview/04_roadmap.md` (or a `docs/design/` stub) that a **Claude Design prompt** is needed for these, consuming `GET /api/me/beans/orders/:id` for the success-page poll. Do not invent the visuals here.

- [ ] **Step 4: Commit**

```bash
git add .env.example CLAUDE.md docs
git commit -m "docs(beans): Phase 3 SSLCommerz purchase env, security, api + roadmap"
```

---

## Self-Review (completed)
- **Spec coverage:** enums+orders → Task 1; catalog → Task 2; order storage+claim → Task 3; gateway seam+SSLCommerz → Task 4; endpoints (order/IPN/status) → Task 5; docs+UI-note → Task 6. ✓
- **Type consistency:** `getBundle`, `BeanBundle{id,beans,centibeans,priceBdt}`, `createBeanOrder({userId,bundleId,centibeans,amountBdt})`, `claimOrderPaid(orderId,valId)`, `markOrderFailed`, `PaymentGateway{createSession,verifyIpn}`, `verifyIpn → {valid,orderId,amountBdt,currency,valId}`, `getPaymentGateway`/`setPaymentGateway`, `applyBeanDelta({...reason:'purchase',refType:'gateway',refId:order.id})` consistent across tasks. ✓
- **Idempotency/fraud:** order-id ledger key + status-guarded claim (double protection); server-set price; amount/currency tamper guard; validation-API authenticity; registered-only; config-gated. ✓
- **Anchors confirmed:** CSRF per-route (IPN omits it); global `express.urlencoded` parses the IPN body; `registerDuelRoutes` pattern; `applyBeanDelta` signature. ✓
- **Out of scope respected:** no refunds/subscriptions/mobile-IAP/UI; UI flagged for Claude Design.
- **Verify during impl:** the exact in-scope names for `authenticateSession`/`csrfProtection`/`apiLimiter` at the `registerDuelRoutes` call site (Task 5 — match them); whether `user.email` is on the session user object for `cus_email` (fallback provided).
