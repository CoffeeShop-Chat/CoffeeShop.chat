# Pro Tier — Phase 1: Entitlement Core + Ghost Mode + Location Grid-Snapping — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-02
**Author:** Engineering (Claude Code)

## Context

GeoWhisper (CoffeeShop.chat) is an anonymous, location-based social chat app with no monetization today. We are introducing a paid **"Pro"** tier, monetized through a virtual currency called **Beans** (privacy-first feature set, because "control over your presence" is both the highest-converting category and the most safety-defensible one for an anonymous + location brand).

### Monetization model (decided)
- **Beans** are the in-app virtual currency. **Pro is purchased by spending Beans** for a fixed duration:
  - **1 day = 100 Beans**, **1 month = 3,000 Beans**, **1 year = 36,000 Beans**.
- **Buying Beans:** sold in **bulk-discounted bundles** (bigger bundle → cheaper per Bean; the per-Bean BDT rate is *not* constant across tiers — that discount is intentional) via a **Bangladesh local payment gateway (bKash / Nagad / SSLCommerz)**, delivered on the **web**. Because Apple/Google forbid third-party payment for in-app digital goods, the **mobile apps show the Bean balance but contain no "buy Beans" button** (purchase happens on web).
  - **Minimum bundle = BDT 50 / 500 Beans** (= 5× the 100-Bean day-pass, 10 Beans/BDT). This is chosen deliberately: a standalone BDT 10 SKU (~$0.08) is below Apple's ~$0.29 IAP floor and cannot be a store SKU, whereas **BDT 50 (~$0.41) clears it** — so the minimum bundle also keeps a future Apple-IAP rail viable.
  - **Optional iOS Apple-IAP rail (future, Phase 3):** the entitlement/Beans model is rail-agnostic, so Apple IAP *could* be added as a second, iOS-only rail later if iOS conversion proves worth the 15–30% cut. Not pursued now (Bangladesh is ~95% Android; the local gateway + web purchase already serves iOS users via balance reflection).
- **Earning Beans:** playing trivia earns Beans — **1 Bean per duel win, ¼ Bean per question attempted** — credited **only in the mobile app with a valid device-attestation token** (Play Integrity / App Attest). Trivia is fully playable on web too, but **web play earns 0 Beans** (practice). **Bot/DuelBot duels earn 0 Beans.** A **daily earn cap** and the existing server-authoritative timing bound abuse. This gives an honest reason to install the app without removing web features.
- **Trade-off accepted:** Bean-funded Pro does **not auto-renew** (users re-spend Beans each period) — a deliberate fit for a prepaid, micro-payment, BD-first market over auto-renewing subscriptions.

The full offering is multi-subsystem, decomposed into phases. **This spec covers Phase 1 only:**

- The **entitlement core** — how a user is marked Pro (`tier`/`proExpiresAt`) and how features gate on it. (The Beans economy later sets `proExpiresAt` by spending Beans; the model is identical.)
- An **admin "grant Pro" toggle** for testing (no Beans/payments wired in Phase 1).
- **Ghost Mode** — the flagship privacy feature: stay active without appearing to strangers in discovery, with consent + **anti-stalking invariants**.
- **Discovery location grid-snapping** — a hard safety prerequisite for the "you cannot stalk" guarantee (see Unit 4).

**Out of scope (later phases):** the **Beans economy** — ledger, earn-with-attestation, spend-on-Pro (Phase 2); the **local-gateway Bean purchase** flow (Phase 3); presence control / advanced filters / higher self-limits / ad-free / cosmetics (Phase 4). All UI screens are produced separately via Claude Design prompts.

### Research findings that justify these choices (summary)
- **Model:** hybrid wins (hybrid buyers ≈7% of buyers → ≈25% of revenue). We implement the hybrid as a **virtual-currency (Beans)** layer — Beans are *bought* (bundles) and *earned* (trivia), and *spent* on time-boxed Pro — which fits a prepaid, micro-payment, BD-first market better than auto-renewing card subscriptions.
- **Feature:** incognito/invisible browsing is a proven, broadly-available paid feature (Tinder ships it on its *lowest* paid tier).
- **Safety guardrail:** the only safe invisible-mode design is consent-based (Bumble Incognito: hidden users still respect blocks and become visible to people they engage first). Safety tools (block/ignore/report) must stay free.
- **Anonymous-identity monetization:** selling *privacy/control* as the premium product aligns with the anonymous brand rather than fighting it.
- **Separate safety note (not Phase 1, but logged):** USENIX Security 2024 (KU Leuven) shows distance-sorted discovery enables trilateration and that ~111m coordinate rounding (which GeoWhisper uses at 0.001°) is insufficient in sparse areas; the proven fix is server-side grid-snapping. Tracked as a future discovery-hardening item, independent of Pro.

## Goal

A registered user can be marked Pro (via admin grant in Phase 1). A Pro user can toggle Ghost Mode; while on, they do not appear in other users' discovery/active list, but ongoing conversations and all safety controls are unaffected. When Pro lapses, Ghost Mode stops taking effect.

## Architecture

Three units, each independently testable:

1. **Entitlement model + `isPro()` gate** (`server/entitlements.ts`, schema fields) — the single source of truth for "is this user currently Pro."
2. **Ghost Mode** (schema field + discovery query filter + toggle endpoint) — consumes `isPro()`.
3. **Admin grant** (admin route) — the Phase-1 stand-in for billing; sets the entitlement directly.

### Unit 1 — Entitlement model & gate

**Schema (`shared/schema.ts`, `users` table, near the existing `isRegistered`/`isAdmin` flags):**

```ts
tier: varchar("tier", { length: 10 }).notNull().default("free"),     // 'free' | 'pro'
proExpiresAt: timestamp("pro_expires_at"),                           // null for free; set while Pro
ghostMode: boolean("ghost_mode").notNull().default(false),           // used by Unit 2
```

A `TIERS = ['free', 'pro'] as const` enum + Zod validation alongside the existing enums.

**`server/entitlements.ts` (new) — pure, dependency-light:**

```ts
import type { User } from "@shared/schema";

/** Is the user currently a paying Pro? Tier must be 'pro' AND not expired. */
export function isPro(user: Pick<User, "tier" | "proExpiresAt">, now: Date = new Date()): boolean {
  return user.tier === "pro" && !!user.proExpiresAt && user.proExpiresAt.getTime() > now.getTime();
}
```

- Gating everywhere uses `isPro(user)` — never a raw `tier` read — so expiry is always honored.
- **Client exposure:** `sanitizeUserData()` (`server/routes.ts:102`) adds a computed `isPro: boolean`. The raw `tier`/`proExpiresAt`/`ghostMode` are **never** exposed for *other* users. The user's *own* record (`GET /api/users/me`) additionally returns `proExpiresAt` (for "renews on…" UI) and `ghostMode`.

**Lazy expiry reset:** when a user's own session is loaded (e.g., in `getUserBySessionToken` or the `/api/users/me` path) and `tier === 'pro'` but `isPro()` is false (expired), reset `tier='free'`, `proExpiresAt=null`, `ghostMode=false` in a single update. This keeps the discovery query simple (it can trust `ghostMode` directly) and guarantees a lapsed user reappears and loses Pro features. (Defense-in-depth: the toggle endpoint and discovery filter also respect `isPro()` directly, so a not-yet-reset row is still handled correctly.)

### Unit 2 — Ghost Mode

**Behavior (the consent model):**
- A Ghost user is **excluded from discovery shown to other users**: `GET /api/users/active` and `GET /api/matches`.
- A Ghost user **still browses normally** — they see everyone; Ghost only hides *them* from others.
- A Ghost user **remains visible to anyone they already have a conversation with** (ongoing chats never break).
- If a Ghost user **initiates a message to a new person**, that recipient can see and converse with them — engaging reveals you to that person (consent-based, mirrors Bumble Incognito).
- Bots (TriviaBot/SupportBot) are unaffected (they are not Ghost).

**Anti-stalking invariants (hard requirements — "invisible, but cannot stalk"):**
These are explicit, testable guarantees, not aspirations:
1. **Never bypasses block/ignore.** A Ghost user cannot view, message, or otherwise reach a user who has ignored/blocked them — identical to a non-Ghost user.
2. **No asymmetric surveillance.** Going invisible grants **zero** extra visibility of others: a Ghost user sees exactly what a free user sees — no enhanced location precision, no online/last-active of others beyond the free baseline, and (consistent with the excluded features) **no "who viewed you."** Invisibility is one-directional hiding, never a one-way mirror.
3. **Contact reveals you.** Any outbound interaction (initiating a DM) makes the Ghost user visible to that recipient; you cannot interact while remaining hidden *to the person you interacted with*.
4. **No precise location is ever exposed** to anyone — enforced by Unit 4 (grid-snapping), so a Ghost (or any) user cannot be trilaterated or followed.
5. **Standard anti-harassment limits still apply** to a Ghost user (existing message rate limits / ignore), so invisibility cannot be used to mass-contact under cover.

**Implementation:**
- **Discovery exclusion** in `server/storage.ts`. The active-user queries — `getUsersWithinRadius` (~storage.ts:351), `getUsersByCity` (~529), `getUsersByDistrict` (~486), and the global no-location fallback — add `AND ghost_mode = false` to the candidate filter (a simple boolean check, no tier/expiry join).
  - **Why this is correct on expiry without checking `isPro` in SQL:** `ghost_mode` can only be set `true` by a currently-Pro user (the toggle gates on `isPro()`), and lazy expiry reset clears it the next time the lapsed user loads their session. The only stale window is an expired-Pro user who set Ghost and then never opens the app again — and such a user is already excluded from discovery by the existing `lastActive > now − 1h` filter, so they cannot wrongly appear or wrongly hide in any list a viewer actually sees. Keeping the SQL a plain boolean avoids threading tier/expiry through four query paths.
- **Conversation carve-out:** `getConversations` (~storage.ts:1120) and the conversation/message lookups do **not** filter on `ghost_mode` — they already key off message history, so existing and newly-initiated conversations show the Ghost user normally. No change needed there; we simply must *not* add a ghost filter to those paths.
- **Toggle endpoint:** `POST /api/users/me/ghost-mode` body `{ enabled: boolean }`, behind auth + CSRF. Returns 403 unless `isPro(currentUser)`. Sets `users.ghostMode`. (A non-Pro user can always *disable*, never *enable*.)
- **WebSocket presence:** unchanged. `isUserOnline()` is used only for message *delivery*, not exposed in discovery, so Ghost Mode does not touch it. (Public "last active" suppression is a Phase-3 "presence control" feature, not Phase 1.)

### Unit 3 — Admin grant (Phase-1 billing stand-in)

Extend `server/adminRoutes.ts`:
- `POST /api/admin/users/:id/pro` body `{ days: number }` → sets `tier='pro'`, `proExpiresAt = now + days`. Logged via the existing `adminActionLogs` audit trail.
- `DELETE /api/admin/users/:id/pro` → sets `tier='free'`, `proExpiresAt=null`, `ghostMode=false`. Also logged.
- Admin-auth gated by the existing admin middleware. This is how we demo/test Pro before Phase 2 IAP exists.

### Unit 4 — Discovery location grid-snapping (safety prerequisite)

Making "you cannot stalk" a real guarantee requires fixing a location-precision weakness that exists today, independent of Pro: GeoWhisper rounds coordinates to 0.001° (~111m). USENIX Security 2024 (KU Leuven) showed that distance-sorted discovery is trilaterable and that ~111m rounding is insufficient in sparse areas; the proven fix used by Tinder (1×1mi) and LOVOO (1×1km) is **server-side grid-snapping** — map every coordinate to the center of a fixed grid cell *before* distance is ever computed.

- **Implementation:** when computing/serving discovery distances (`getUsersWithinRadius`, the distance field in `sanitizeUserData`), snap stored coordinates to a coarse grid-cell center (cell size configurable, e.g. ~1 km) server-side, so all users in a cell are indistinguishable by distance. Never return finer-grained distance than the cell.
- **Scope note:** this is small and high-leverage; it is included in Phase 1 because the user made non-stalking a hard requirement for shipping the invisibility feature. If it proves larger than expected during planning, it splits into "Phase 1b" but must ship *before* Pro launches.

## Data flow

1. Admin grants Pro → `tier='pro'`, `proExpiresAt` set.
2. User calls `POST /api/users/me/ghost-mode {enabled:true}` → passes `isPro()` → `ghostMode=true`.
3. Another user loads `GET /api/users/active` → the Ghost user is excluded from results.
4. The Ghost user opens an existing conversation, or messages someone new → visible there (no ghost filter on conversation paths).
5. `proExpiresAt` passes → on the Ghost user's next session load, lazy reset clears `tier`/`ghostMode` → they reappear in discovery and lose the toggle.

## Error handling & edge cases

- **Enable Ghost without Pro** → `403 { message: "Pro required" }`.
- **Pro expired mid-session** → `isPro()` returns false everywhere; lazy reset normalizes the row; discovery shows the user again.
- **Anonymous (unregistered) user** → cannot be granted Pro in practice (Pro implies a registered account); the admin grant operates on a user id regardless, but the upgrade funnel (anon→registered) is unchanged and out of scope here.
- **Ghost + ignore/block** → safety filters still apply; ghost never reveals a blocked user or bypasses a block.
- **Self-view** → a Ghost user always sees themselves and the full active list; Ghost only affects how *others* see them.

## Testing

Unit (vitest):
- `isPro()` — true when pro + future expiry; false when free, when `proExpiresAt` null, when expired (boundary: `now === proExpiresAt` → false).
- Ghost discovery exclusion (storage-level): a Ghost user is absent from `getUsersWithinRadius`/`getUsersByCity` results; a non-Ghost user is present.
- Lazy reset: an expired-Pro row with `ghostMode=true` is normalized to free + ghostMode false.

- Grid-snapping: two users at slightly different coordinates within the same cell return an identical snapped distance; a user in an adjacent cell differs — and no response ever exposes sub-cell precision.

Integration (supertest against `geowhisper_test` DB):
- `POST /api/users/me/ghost-mode` returns 403 for a free user, 200 for a Pro user.
- A Ghost Pro user does not appear in another user's `GET /api/users/active`, but **does** appear in `GET /api/messages/:id`/conversation list of a partner they've messaged.
- **Anti-stalking:** a Ghost user who has been ignored/blocked by X cannot see or message X (invariant 1); a Ghost user's `GET /api/users/active` payload contains no extra fields/precision vs a free user's (invariant 2); after a Ghost user DMs a new recipient, that recipient can see them (invariant 3).
- Admin `POST /api/admin/users/:id/pro` flips the entitlement and is audit-logged; `DELETE` revokes and clears `ghostMode`.
- `sanitizeUserData` exposes `isPro` but never `tier`/`proExpiresAt`/`ghostMode` for other users.

## Out of scope (future phases)
- **Phase 2 — Beans economy core:** the `beans` balance + an append-only **transaction ledger** (earn / spend / purchase; atomic, idempotent so a duel can't double-credit; stored in integer quarter-Beans to represent ¼); **earning** wired to duel settlement (1/win, ¼/attempt) **gated by Play Integrity / App Attest** (web and bot duels credit 0); **daily earn cap**; and **spending** Beans to set/extend `tier`/`proExpiresAt` at 100/day · 3,000/month · 36,000/year.
- **Phase 3 — Bean purchase via local gateway:** bKash/Nagad/SSLCommerz bundle checkout on web (bulk-discounted), server-side payment verification → credit Beans; mobile shows balance only, no in-app buy button on iOS.
- **Phase 4 — remaining Pro features:** presence control (hide last-active), advanced discovery filters, higher self-limits, ad-free, profile cosmetics/Pro badge.
- **Later:** consumables (duel boosts, profile spotlight).
- **UI:** paywall/upgrade screen, Pro/Ghost settings toggle, Beans wallet/store, Pro badge — drafted via Claude Design prompts when their phase lands.

## Documentation impact (on implementation)
- `docs/01_development/06_api_and_websocket.md` — new `POST /api/users/me/ghost-mode`, admin Pro grant/revoke endpoints, `isPro` field on user payloads.
- `docs/08_security/` — Ghost Mode consent model + the explicit guarantee that it never bypasses block/ignore.
- `docs/00_overview/03_feature_overview.md` + `04_roadmap.md` — Pro tier introduced (Phase 1).
- `CLAUDE.md` — new env/flags if any; the `tier`/`proExpiresAt`/`ghostMode` user fields.
