# Claude Design Prompt — Beans Store (Web, Pro Tier Phase 3)

> Hand this to **Claude Design**. It designs the web Beans-store + purchase-outcome screens **in continuation of** the existing Café Quotidien export. Engineering (Claude Code) has already built the backend (bundle catalog, SSLCommerz gateway, order/IPN/status endpoints); this prompt requests **only the visual design** for the screens that logic needs.

---

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design — do not restyle or redesign anything that already exists, and do not introduce any new theme, tokens, fonts, or components beyond what the system already provides.**

### Source of truth (continue from this exact export)
`/path/to/CoffeeShop_from_claude_design_20260530_v2`

- Design language: **"Café Quotidien"** — warm paper tones, deep espresso ink, a single terracotta "crema" accent; **Playfair Display** (display), **Geist** (body), **JetBrains Mono** (utility); stamped generative avatars; first-class light **and** dark mode.
- Reuse the existing primitives and tokens exactly: the page/phone frame primitives, the `<I name=…>` icon wrapper (per `handoff/icons.md` → lucide map), `<StampAvatar>`, the `cs-btn primary|ghost|secondary`, `cs-stamp`, `cs-tag`, `cs-body`, `h-display`, `eyebrow`, `mono` classes, and the CSS variables in `tokens.css` / `tokens-extra.css` (`--paper`, `--paper-2`, `--ink`, `--ink-2/3`, `--crema`, `--crema-deep`, `--crema-soft`, `--rule`, `--success`, `--warn`, `--danger`, radii `--r-*`, shadows `--shadow-*`).
- **Do not** add new colors, fonts, radii, shadows, or design tokens. **Do not** modify existing screens.
- These screens belong to the **Pro / Beans** surface — match the visual language of the existing Pro / wallet / redeem screens if present; otherwise the closest existing card + CTA patterns.
- **Frame:** design these in the **same screen frame and width as the rest of the export** (the app's web client renders at that width). Buying is web-only, but this does not mean a new desktop layout — reuse the established frame. If a wider/desktop store layout seems wanted, **leave a flagged comment** rather than improvising one.

### What this feature is (so you understand the screens — NOT a license to add to it)
**Buy Beans** = a registered web user purchases Beans (the in-app currency) with real money via the **SSLCommerz** hosted checkout (bKash / Nagad / Rocket / cards). The user picks a **bundle**, the app starts an order and redirects the browser to the SSLCommerz checkout, the user pays, and the payment provider's callback credits the Beans. The browser returns to a **success / fail / cancel** page; the success page **polls** the order status until it reads `paid`. Buying is **web only** (the mobile apps only show the balance + a "buy on web" link — do not design a mobile buy flow).

### STAY ON LINE — design ONLY these screens
Design every screen below in **both light and dark**. Do not add, merge, split, or invent screens or flows beyond this list.

1. **Beans Store** — the bundle picker. Show the user's current **Bean balance**, then the three **bundles** as selectable cards:
   - `starter` — **500 Beans** for **৳50**
   - `month` — **3 000 Beans** for **৳250** (this exactly funds 1 month of Pro)
   - `year` — **36 000 Beans** for **৳2 500** (best value — funds 1 year of Pro)
   Include a "best value" marker on `year`. Primary **"Buy"** CTA per bundle (or a select-then-buy pattern). Include a small line that buying redirects to a secure payment page (bKash / Nagad / cards). Include these states of this screen: the **empty/zero-balance** balance display; a **"redirecting to payment…"** in-between state (after Buy, before the redirect); and a **not-registered gate** — buying requires an account, so an **anonymous** visitor sees a contextual "Create an account to buy Beans" card/prompt **in place of** the Buy CTAs (continue the existing auth/registration visual language — a card/sheet, not a new auth flow). The bundle list can still be visible behind/above the gate so the prices are discoverable.
2. **Purchase success** — the return-from-gateway screen. While the order is still settling it shows a **"Confirming your payment…"** polling state; once confirmed it shows a **success** state ("X Beans added — new balance Y"). Primary CTA back to the Store or to where Beans are spent (Redeem Pro).
3. **Purchase failed** — the payment didn't go through. Clear, non-blaming copy ("Payment didn't complete — you weren't charged for Beans"), a **Try again** CTA back to the Store.
4. **Purchase cancelled** — the user backed out at the gateway. "Purchase cancelled — no charge." CTA back to the Store.

### Explicitly OUT OF SCOPE — do NOT design these (later phases / not built)
A mobile in-app buy flow, refunds UI, subscription/auto-renew management, currency/region selectors, promo codes, Gift Pro, or any new navigation beyond surfacing the Store from the existing Pro/Beans area. If any of these seem implied, **leave a flagged comment** rather than designing them.

### Data contract (use these real values/states — don't invent fields or prices)
- Bundles (server is the only price source — use exactly these): `starter` 500 Beans / ৳50; `month` 3 000 Beans / ৳250; `year` 36 000 Beans / ৳2 500. Currency is **BDT (৳)**.
- Balance: shown in whole **Beans** (the API returns centibeans; 1 Bean = 100 centibeans — display Beans, not centibeans).
- Order status (drives the outcome screens): `pending` → "confirming", `paid` → success, `failed` / `cancelled` → the matching outcome screen.

### Deliverables (mirror the existing export's structure)
1. **`screen-beans-store.jsx`** — all screens above as `function ScreenBeans…({ dark = false })` components in the exact style/structure of the existing `screen-*.jsx` files. Light **and** dark for each. Register them on the canvas the same way existing screens are registered.
2. **Additive handoff updates** (append — do **not** rewrite existing entries):
   - `handoff/copy.md` — every store / success / fail / cancel string, per screen and per state.
   - `handoff/states.md` — the not-registered-gate / redirecting / confirming(polling) / success / failed / cancelled / zero-balance states.
   - `handoff/components.md` — **only** if a genuinely new recipe is unavoidable (e.g. a bundle card); otherwise reuse existing recipes and say so.
3. **`ref/` PNG renders** of each new screen in light + dark, numbered continuing the existing sequence.

### Rules
- Theme fidelity over novelty: if a choice isn't already established in the system, prefer the closest existing pattern; if truly ambiguous, **leave a comment flag** — do not improvise a new direction.
- Every screen in **both** light and dark.
- No new features, screens, or flows beyond the four listed.

---

## Notes for engineering (not part of the Claude Design prompt)
- Backend is shipped: `server/beanBundles.ts` (catalog), `server/payments/` (SSLCommerz gateway), `server/beanPurchaseRoutes.ts` (endpoints). The data flow these screens map to:
  - Store "Buy" → `POST /api/me/beans/order` `{ bundleId }` → `{ redirectUrl, orderId }` → redirect the browser to `redirectUrl`.
  - SSLCommerz returns the browser to `APP_URL`-based `/beans/success|fail|cancel?order=<id>` routes (UX only — the IPN does the real crediting).
  - Success page polls `GET /api/me/beans/orders/:id` until `status === 'paid'`, then shows the new balance.
- Ordering is **registered-users-only** (`403` for anonymous) and **config-gated** (`503` when SSLCommerz env is unset) — the Store should hide/disable Buy and prompt registration accordingly, but that gating logic is engineering's, not a design concern.
- See `docs/01_development/06_api_and_websocket.md` ("Bean Purchase") for the full endpoint contract. When the designs return, transcribe them into the web components (don't re-architect) per the handoff process.
