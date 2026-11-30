# Claude Design Prompt — Beans Store + Friends (Web)

> Hand this **one file** to **Claude Design**. It designs two web feature surfaces — the **Beans Store** (Pro Tier Phase 3 purchase) and **Friends** — **in continuation of** the existing Café Quotidien export. Engineering (Claude Code) has already built both backends; this prompt requests **only the visual design** for the screens that logic needs. Two features, one shared design system, one hand-off.

---

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design — do not restyle or redesign anything that already exists, and do not introduce any new theme, tokens, fonts, or components beyond what the system already provides.** This brief covers **two features** (Beans Store, then Friends); both reuse the same primitives below.

### Source of truth (continue from this exact export)
`/path/to/CoffeeShop_from_claude_design_20260530_v2`

- Design language: **"Café Quotidien"** — warm paper tones, deep espresso ink, a single terracotta "crema" accent; **Playfair Display** (display), **Geist** (body), **JetBrains Mono** (utility); stamped generative avatars; first-class light **and** dark mode.
- Reuse the existing primitives and tokens exactly: the page/phone frame primitives, the `<I name=…>` icon wrapper (per `handoff/icons.md` → lucide map), `<StampAvatar>`, the `cs-btn primary|ghost|secondary`, `cs-card`, `cs-stamp`, `cs-tag`, `cs-body`, `h-display`, `eyebrow`, `mono` classes, and the CSS variables in `tokens.css` / `tokens-extra.css` (`--paper`, `--paper-2`, `--ink`, `--ink-2/3`, `--crema`, `--crema-deep`, `--crema-soft`, `--rule`, `--success`, `--warn`, `--danger`, radii `--r-*`, shadows `--shadow-*`).
- **Do not** add new colors, fonts, radii, shadows, or design tokens. **Do not** modify existing screens.
- **Frame:** design every screen in the **same screen frame and width as the rest of the export** (the app's web client renders at that width). Reuse the established frame — do **not** improvise a new desktop layout. If a wider/desktop layout seems wanted, **leave a flagged comment** rather than improvising one.

### Global rules (apply to BOTH features)
- Theme fidelity over novelty: if a choice isn't already established in the system, prefer the closest existing pattern; if truly ambiguous, **leave a comment flag** — do not improvise a new direction.
- Every screen/state in **both** light and dark.
- Design ONLY the screens/states listed under each feature's "STAY ON LINE". Do not add, merge, split, or invent screens or flows beyond those lists. If anything in an "OUT OF SCOPE" list seems implied, **leave a flagged comment** rather than designing it.

---

# Feature 1 — Beans Store (Pro Tier · Phase 3)

These screens belong to the **Pro / Beans** surface — match the visual language of the existing Pro / wallet / redeem screens if present; otherwise the closest existing card + CTA patterns.

### What this feature is (so you understand the screens — NOT a license to add to it)
**Buy Beans** = a registered web user purchases Beans (the in-app currency) with real money via the **SSLCommerz** hosted checkout (bKash / Nagad / Rocket / cards). The user picks a **bundle**, the app starts an order and redirects the browser to the SSLCommerz checkout, the user pays, and the payment provider's callback credits the Beans. The browser returns to a **success / fail / cancel** page; the success page **polls** the order status until it reads `paid`. Buying is **web only** (the mobile apps only show the balance + a "buy on web" link — do not design a mobile buy flow).

### STAY ON LINE — design ONLY these screens (both light + dark)
1. **Beans Store** — the bundle picker. Show the user's current **Bean balance**, then the three **bundles** as selectable cards:
   - `starter` — **500 Beans** for **৳50**
   - `month` — **3 000 Beans** for **৳250** (this exactly funds 1 month of Pro)
   - `year` — **36 000 Beans** for **৳2 500** (best value — funds 1 year of Pro)
   Include a "best value" marker on `year`. Primary **"Buy"** CTA per bundle (or a select-then-buy pattern). Include a small line that buying redirects to a secure payment page (bKash / Nagad / cards). Include these states of this screen: the **empty/zero-balance** balance display; a **"redirecting to payment…"** in-between state (after Buy, before the redirect); and a **not-registered gate** — buying requires an account, so an **anonymous** visitor sees a contextual "Create an account to buy Beans" card/prompt **in place of** the Buy CTAs (continue the existing auth/registration visual language — a card/sheet, not a new auth flow). The bundle list can still be visible behind/above the gate so the prices are discoverable.
2. **Purchase success** — the return-from-gateway screen. While the order is still settling it shows a **"Confirming your payment…"** polling state; once confirmed it shows a **success** state ("X Beans added — new balance Y"). Primary CTA back to the Store or to where Beans are spent (Redeem Pro).
3. **Purchase failed** — the payment didn't go through. Clear, non-blaming copy ("Payment didn't complete — you weren't charged for Beans"), a **Try again** CTA back to the Store.
4. **Purchase cancelled** — the user backed out at the gateway. "Purchase cancelled — no charge." CTA back to the Store.

### Explicitly OUT OF SCOPE — do NOT design (flag as comments if implied)
A mobile in-app buy flow, refunds UI, subscription/auto-renew management, currency/region selectors, promo codes, Gift Pro, or any new navigation beyond surfacing the Store from the existing Pro/Beans area.

### Data contract (use these real values/states — don't invent fields or prices)
- Bundles (server is the only price source — use exactly these): `starter` 500 Beans / ৳50; `month` 3 000 Beans / ৳250; `year` 36 000 Beans / ৳2 500. Currency is **BDT (৳)**.
- Balance: shown in whole **Beans** (the API returns centibeans; 1 Bean = 100 centibeans — display Beans, not centibeans).
- Order status (drives the outcome screens): `pending` → "confirming", `paid` → success, `failed` / `cancelled` → the matching outcome screen.

### Deliverables
1. **`screen-beans-store.jsx`** — all screens above as `function ScreenBeans…({ dark = false })` components in the exact style/structure of the existing `screen-*.jsx` files. Light **and** dark for each. Register them on the canvas the same way existing screens are registered.
2. **Additive handoff updates** (append — do **not** rewrite existing entries):
   - `handoff/copy.md` — every store / success / fail / cancel string, per screen and per state.
   - `handoff/states.md` — the not-registered-gate / redirecting / confirming(polling) / success / failed / cancelled / zero-balance states.
   - `handoff/components.md` — **only** if a genuinely new recipe is unavoidable (e.g. a bundle card); otherwise reuse existing recipes and say so.
3. **`ref/` PNG renders** of each new screen in light + dark, numbered continuing the existing sequence.

---

# Feature 2 — Friends

These screens belong to the **social / discovery** surface — match the visual language of the existing active-users / chat / duel screens, reusing the row + avatar + CTA patterns already established there.

### What this feature is (so you understand the screens — NOT a license to add to it)
**Friends** = a **mutual-consent** relationship between two registered users (one sends a request, the other accepts). It is **not** a one-way follow, and it is **separate** from the existing one-way "favorites" bookmark. A friendship gives the two people a stable list of each other and a quick path to DM. Friends are **registered-users-only** on both ends. Crucially for this design: **a friend payload carries no location, no distance, and no presence (online / last-seen)** — being someone's friend reveals nothing about where they are or whether they're online. There is no friends-of-friends, no search, no leaderboard.

### STAY ON LINE — design ONLY these screens/states (both light + dark)
1. **Friends list** — the user's accepted friends. Each row = a `<StampAvatar>` + username + the friend's interests (as `cs-tag`s) + a **"Message"** (DM) action that opens the existing chat. Reuse the existing active-users/conversation **row** pattern. Include the **empty state**: "No friends yet — add people you meet." (continue the existing empty-state visual language).
2. **Incoming requests** — pending requests *received* by the user (people who asked to be the user's friend). Each row = `<StampAvatar>` + username + interests, with two per-row actions: **Accept** (primary) and **Decline** (ghost/secondary). Include the **empty state** (e.g. "No pending requests."). This can be a section/tab alongside the Friends list or its own view — reuse the closest existing list/tab pattern; do **not** invent a new navigation paradigm.
3. **The "Add friend" affordance** — a small inline control that surfaces the friendship status and the next action. Design it in its **FOUR states**, and show it placed in **three contexts**: on an **active-users row**, in the **chat header**, and on the **duel-results screen**.
   - `none` → **"Add friend"** button (primary/ghost as fits the context).
   - `pending_out` → **"Requested"** — a disabled/quiet state showing the request is outbound, **with a cancel affordance** (cancel removes the outbound request).
   - `pending_in` → **"Accept / Decline"** — the other person already requested *you*, so offer the two inline actions here too.
   - `friends` → **"Friends ✓"** — a quiet confirmed state (not a primary CTA).

### Explicitly OUT OF SCOPE — do NOT design (flag as comments if implied)
- **Gift Pro** (deferred).
- **Presence / online / last-seen indicators** anywhere — there is no presence data in any friend payload; do not draw green dots, "online now", "active Xm ago", etc.
- **Location or distance** on any friend row or the add-friend affordance (friend payloads carry none).
- A **friends leaderboard** or any ranking of friends.
- **Username search / "find people"** — adding a friend happens only from an existing row/header/result, never from a search box.
- Any new navigation beyond surfacing Friends + the add-friend affordance from the existing social surface.

### Data contract (use these real response shapes/states — don't invent fields)
These are the exact server responses (no latitude/longitude, no lastActive/presence, no distance):
- `GET /api/friends` → `{ friends: [ { id, username, avatarUrl, ageRange, gender, bio, city, country, averageRating, ratingCount, isPro } ] }`
- `GET /api/friends/requests` → `{ requests: [ { id, username, avatarUrl, ageRange, gender, bio, city, country, averageRating, ratingCount, isPro } ] }` (each entry is the **requester's** profile)
- `GET /api/friends/status/:id` → `{ status: 'none' | 'pending_out' | 'pending_in' | 'friends' }` — exactly the four states of the add-friend affordance.

Notes on the fields, so the design uses only what exists:
- `city`/`country` are coarse profile text (not coordinates and not a live location) — show them only if the existing profile-row pattern already shows them; do **not** add a map, distance, or precision beyond what's there.
- `isPro` may carry the existing Pro marker if other rows already show one; reuse that marker, don't invent a new one.
- `averageRating`/`ratingCount` may render with the existing rating stamp if that pattern exists on comparable rows; otherwise omit. Don't invent a new rating treatment.

### Deliverables
1. **`screen-friends.jsx`** — all screens/states above as `function ScreenFriends…({ dark = false })` components in the exact style/structure of the existing `screen-*.jsx` files (including the add-friend affordance shown in its four states across the three contexts). Light **and** dark for each. Register them on the canvas the same way existing screens are registered.
2. **Additive handoff updates** (append — do **not** rewrite existing entries):
   - `handoff/copy.md` — every Friends string: list, requests, the four affordance states, and both empty states.
   - `handoff/states.md` — the `none` / `pending_out` (+cancel) / `pending_in` (accept+decline) / `friends` affordance states, and the two empty states.
   - `handoff/components.md` — **only** if a genuinely new recipe is unavoidable (e.g. an add-friend inline control); otherwise reuse existing row/button/tag recipes and say so.
3. **`ref/` PNG renders** of each new screen in light + dark, numbered continuing the existing sequence.

---

## Notes for engineering (NOT part of the Claude Design prompt above)

**Beans Store** — backend shipped (`server/beanBundles.ts`, `server/payments/`, `server/beanPurchaseRoutes.ts`):
- Store "Buy" → `POST /api/me/beans/order { bundleId }` → `{ redirectUrl, orderId }` → redirect the browser to `redirectUrl`.
- SSLCommerz returns the browser to `APP_URL`-based `/beans/success|fail|cancel?order=<id>` routes (UX only — the IPN does the real crediting).
- Success page polls `GET /api/me/beans/orders/:id` until `status === 'paid'`, then shows the new balance.
- Ordering is **registered-only** (`403`) and **config-gated** (`503` when SSLCommerz env unset) — the Store hides/disables Buy + prompts registration; gating is engineering's, not a design concern. Full contract: `docs/01_development/06_api_and_websocket.md` → "Bean Purchase".

**Friends** — backend shipped (`shared/schema.ts` `friendships`, `server/storage.ts`, `server/friendRoutes.ts`, `server/security.ts` `friendRequestLimiter` 30/hr, `FRIENDS_CAP = 500`). The whole API is keyed by the **other user's id** (never an internal row id), so each entry's `id` from `GET /api/friends` / `/requests` drives the actions directly:
- read `GET /api/friends/status/:userId` for the four states; `none` → `POST /api/friends/requests { addresseeId }`; `pending_out` cancel → `DELETE /api/friends/:userId`; `pending_in` → `POST /api/friends/requests/:userId/accept` | `/decline` (`:userId` = the requester's id from the `GET /requests` entry); `friends` → no action (DM / remove via existing patterns).
- Requests are **registered-only** and **refused across an ignore either direction** — the UI should degrade gracefully on `403`, not design a special-case screen. Anti-stalking properties: `docs/08_security/04_privacy_and_gdpr.md` → "Friends — anti-stalking".

When each design returns, transcribe it into the web components (don't re-architect) per the handoff process. Gift Pro and any presence/search/leaderboard surfaces remain out of scope.
