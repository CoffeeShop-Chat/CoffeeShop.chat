# Pro Tier — Phase 3: Bean Purchase (SSLCommerz) — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-03
**Builds on:** Phase 2a (Beans ledger + `applyBeanDelta`) — shipped (PR #27).
**Spec parents:** `docs/superpowers/specs/2026-06-02-pro-tier-phase2a-beans-economy-design.md`

## Context

Beans can be earned (duels) and spent (Pro), but not yet **bought**. Phase 3 lets a registered user buy Beans with real money via **SSLCommerz** — a Bangladesh payment aggregator that covers bKash, Nagad, Rocket, cards, and bank channels through one hosted-checkout + IPN integration. Purchase happens on the **web** (Apple/Google forbid third-party payment for in-app digital goods; the mobile apps show the balance + a "buy on web" link, no in-app buy button). Beans are credited through the existing idempotent `applyBeanDelta` primitive.

### Decisions locked during brainstorming
- **SSLCommerz aggregator**, implemented behind a small **`PaymentGateway` interface** (mirrors the `AttestationVerifier`/`QuestionProvider` seams) so a future direct-bKash provider can slot in.
- **Static bundle catalog** in code (server is the only price source; client sends `bundleId`, never an amount).
- **The IPN is the source of truth** — a public, signature-**and**-validation-API-verified server-to-server callback. Browser success/fail/cancel redirects are UX only (lossy/spoofable).
- **Idempotent credit keyed by `order.id`**; server-set price + amount-tamper + currency checks; order status-guarded claim (`pending→paid`).
- **Registered users only** (real money; gateway needs customer name/email/phone; support/refunds). Aligns with Phase-1 "Pro requires registered."
- **Config-gated/fail-closed**: ordering disabled unless SSLCommerz env is set.

### Ledger extension
`shared/schema.ts`: `BEAN_REASONS` gains `'purchase'`; `BEAN_REF_TYPES` gains `'gateway'`. (The `bean_transactions` `reason`/`refType` columns are `varchar(20)` — no schema change beyond the const enums; the new values are validated at the app layer.)

### Out of scope
- Refunds (manual via admin + a future negative ledger adjustment).
- Auto-renewing subscriptions; any mobile in-app purchase.
- Direct bKash/Nagad providers (the interface admits them later).
- The web Beans-store / success-fail pages **UI** → a separate **Claude Design prompt** (engineering/design split); this spec covers the API + a minimal redirect handling contract.

## Goal

A registered web user picks a bundle, is redirected to SSLCommerz, pays with bKash/Nagad/card, and — when the verified IPN arrives — has the bundle's Beans credited exactly once. Every failure path (bad signature, tampered amount, replay, gateway down, unconfigured) credits nothing and never corrupts the balance.

## Architecture

### Unit 1 — Bundle catalog (`server/beanBundles.ts`)
```ts
export interface BeanBundle { id: string; beans: number; centibeans: number; priceBdt: number; }
export const BEAN_BUNDLES: BeanBundle[] = [
  { id: 'starter', beans: 500,    centibeans: 50_000,    priceBdt: 50 },
  { id: 'month',   beans: 3_000,  centibeans: 300_000,   priceBdt: 250 },
  { id: 'year',    beans: 36_000, centibeans: 3_600_000, priceBdt: 2_500 },
];
export function getBundle(id: string): BeanBundle | undefined { return BEAN_BUNDLES.find(b => b.id === id); }
```
`centibeans = beans * 100` (the ledger unit). `starter` (৳50/500) is the floor-clearing minimum; `month`/`year` exactly fund the matching Pro tiers; bulk discount is in the BDT price.

### Unit 2 — Orders (`shared/schema.ts` + storage)
New table `bean_orders`:
```ts
export const beanOrders = pgTable("bean_orders", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bundleId: varchar("bundle_id", { length: 40 }).notNull(),
  centibeans: integer("centibeans").notNull(),      // Beans to credit on success
  amountBdt: integer("amount_bdt").notNull(),        // taka (integer); server-set from the bundle
  currency: varchar("currency", { length: 8 }).notNull().default("BDT"),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|paid|failed|cancelled
  gatewayTranId: varchar("gateway_tran_id", { length: 64 }), // our tran id sent to the gateway (== order id)
  gatewayValId: varchar("gateway_val_id", { length: 128 }),  // SSLCommerz val_id on success
  createdAt: timestamp("created_at").notNull().defaultNow(),
  paidAt: timestamp("paid_at"),
}, (t) => [ index("bean_orders_user_idx").on(t.userId), index("bean_orders_status_idx").on(t.status) ]);
```
Storage: `createBeanOrder(...)`; `getBeanOrder(id)`; `claimOrderPaid(orderId, valId)` — a status-guarded `UPDATE ... SET status='paid', paidAt, gatewayValId WHERE id=? AND status='pending' RETURNING` (claim pattern; returns the row only if THIS call transitioned it). `markOrderFailed(orderId)`. The tranId we send the gateway **is the order id** (so the IPN maps straight back).

### Unit 3 — `PaymentGateway` seam + SSLCommerz (`server/payments/`)
```ts
export interface PaymentGateway {
  // Initiate a hosted-checkout session; returns the URL to redirect the browser to.
  createSession(input: {
    order: { id: string; amountBdt: number; currency: string };
    customer: { name: string; email: string };
    urls: { success: string; fail: string; cancel: string; ipn: string };
  }): Promise<{ redirectUrl: string }>;
  // Verify a raw IPN payload (signature/hash + the gateway's validation API).
  verifyIpn(payload: Record<string, string>): Promise<{
    valid: boolean; orderId: string; amountBdt: number; currency: string; valId: string;
  }>;
}
```
`SslcommerzGateway` implements it with an **injectable HTTP client** (`fetch`-like, mockable — same pattern as the attestation `decode` and the AI `CliRunner`):
- `createSession` → POST the SSLCommerz session API (store id/password, `total_amount`, `tran_id=order.id`, success/fail/cancel/ipn URLs) → return `GatewayPageURL`.
- `verifyIpn` → verify the `verify_sign`/`verify_key` hash against the store password, then call the SSLCommerz **validation API** with `val_id` and confirm `status` is `VALID`/`VALIDATED`, returning the gateway-reported `tran_id` (→ orderId), `amount`, `currency`, `val_id`. Any failure → `{ valid: false }`.

A factory wires `SslcommerzGateway` when `SSLCOMMERZ_STORE_ID` + `SSLCOMMERZ_STORE_PASSWORD` are set (sandbox vs live via `SSLCOMMERZ_SANDBOX`); otherwise the gateway is absent and ordering is disabled (fail-closed).

### Unit 4 — Endpoints (`server/routes.ts` or a new `server/beanPurchaseRoutes.ts`)
- **`POST /api/me/beans/order`** — `authenticateSession + csrfProtection + apiLimiter`. Rejects if not `isRegistered` (`403 { message: 'Register to buy Beans' }`) or gateway unconfigured (`503`). Body `{ bundleId }` → `getBundle` (400 if unknown) → `createBeanOrder` (status pending, **amount/centibeans from the bundle, server-side**) → `gateway.createSession({ order, customer: {from the user}, urls: {built from APP_URL} })` → `{ redirectUrl }`.
- **`POST /api/payments/sslcommerz/ipn`** — **PUBLIC**, mounted with a urlencoded body parser, NO `authenticateSession`/`csrfProtection` (the gateway can't supply them; authenticity comes from `verifyIpn`). Flow: `verifyIpn(req.body)` → if `!valid` → 200 (ack, no credit) ; load order by `orderId`; verify `amountBdt === order.amountBdt && currency === order.currency` (tamper guard) else `markOrderFailed` + 200; in one `db.transaction`: `claimOrderPaid(orderId, valId)` — if it didn't claim (already paid/failed) → 200 (idempotent); else `applyBeanDelta(tx, { userId: order.userId, amount: order.centibeans, reason: 'purchase', refType: 'gateway', refId: order.id })`. Always 200 to the gateway on a handled event (so it stops retrying); log anomalies. (CSRF/global middleware must skip this path — mount before/around the CSRF middleware or exempt it.)
- **`GET /api/me/beans/orders/:id`** — `authenticateSession`; returns `{ status, beans, amountBdt }` for the success page to poll (scoped to the owning user).

### Unit 5 — Web redirect handling (minimal; UI via Claude Design)
SSLCommerz redirects the browser to `APP_URL`-based `success`/`fail`/`cancel` routes. These are **UX only**: the success page polls `GET /api/me/beans/orders/:id` until `paid` (the IPN does the real crediting). The actual store/wallet/success-page visuals are a Claude Design prompt; engineering provides the routes + the order-status poll.

## Data flow (happy path)
Pick bundle → `POST /api/me/beans/order` (server creates pending order, server-side price) → redirect to SSLCommerz → user pays via bKash → SSLCommerz IPN → server `verifyIpn` (signature + validation API) → amount/currency match → claim `pending→paid` + `applyBeanDelta(purchase, gateway, orderId)` once → balance updated. Browser lands on the success page, which polls the order until `paid`.

## Error handling & fraud
- **Replay / duplicate IPN** → `claimOrderPaid` no-ops (already paid) and the ledger unique key blocks a second credit. → no double credit.
- **Tampered amount/currency** → mismatch vs the server-stored order → `markOrderFailed`, no credit.
- **Forged IPN** → `verifyIpn` (hash + validation API) fails → no credit.
- **Client-supplied price** → impossible; price is read from the catalog by `bundleId`, server-side.
- **Gateway down / unconfigured** → order endpoint returns 503 (no order created); IPN errors are caught and logged, return 200 so the gateway can retry later (the order stays pending; a stale-pending sweep can expire it — future).
- **Unregistered** → 403 before any order.
- No secrets logged; IPN logs omit PII.

## Testing
`SslcommerzGateway` + endpoints with an **injected fake HTTP client** (no live gateway):
- `createSession` posts the server-side amount + order-id tran id and returns the redirect URL.
- IPN: valid (signature + validation ok, amount matches) → order `paid` + Beans credited **once** + balance == bundle centibeans; invalid signature → no credit; amount mismatch → `failed`, no credit; duplicate/replay IPN → idempotent (one credit); a non-pending order → no double credit.
- `POST /api/me/beans/order`: 403 unregistered; 400 unknown bundle; 503 unconfigured; happy path creates a pending order with the catalog amount.
- `GET /api/me/beans/orders/:id`: returns status, scoped to the owner.
Sandbox SSLCommerz = a manual end-to-end checklist (real redirect + IPN), documented for release.

## Config / secrets
`SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_SANDBOX` (`true`/`false`), `APP_URL` (base for success/fail/cancel/ipn URLs). Ordering enabled only when store id + password are present.

## Documentation impact (on implementation)
- `.env.example` + `CLAUDE.md` — the SSLCommerz env vars; bundle catalog; the public IPN endpoint + that it's the source of truth; ordering is registered-only + config-gated.
- `docs/08_security/` — IPN verification (signature + validation API), amount-tamper + idempotency model, registered-only.
- `docs/01_development/06_api_and_websocket.md` — `POST /api/me/beans/order`, `GET /api/me/beans/orders/:id`, public `POST /api/payments/sslcommerz/ipn`.
- `docs/00_overview/04_roadmap.md` — Phase 3 (Bean purchase) shipped (pending live SSLCommerz creds + on-gateway verification); Friends/Gift-Pro + Phase 2c remain.
- A Claude Design prompt for the web Beans-store + success/fail/cancel pages.
