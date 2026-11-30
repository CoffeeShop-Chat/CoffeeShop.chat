# Mobile design-audit Phase 1 — quick wins (visual + behavior)

**Date:** 2026-07-16
**Status:** Approved (founder, 2026-07-16)
**Source:** Design audit of the Android app (emulator, v1.2 debug) against the Claude Design mock — project `1eebe362-137f-43fd-ad9f-01f123ac0507`, files `screen-mobile-auth.jsx`, `screen-mobile-tabs.jsx`, and the binding token sheets (`handoff/mobile-auth-tokens.md`, `handoff/mobile-tabs-tokens.md`, `handoff/mobile-duels-dark-tokens.md`; vendored copies under `docs/design/`).

## Context

The audit found the token plumbing correct (theme hex values, `duelTokens`, `CafeTabBar` all match the sheets; measured page/card backgrounds are exact) but a handful of systematic bugs and unadopted layouts make the app read as off-design. Phase 1 fixes the mechanical issues — everything that needs no per-screen design decision. Phase 2 (separate spec, not yet planned) covers layout adoption (Welcome redesign, Location icon-cards, empty states, header idiom, Terms button row, Paper dialogs, canonical age/gender option sets, and a possible Claude Design pass for Login/Magic Link, which have no mock).

Phase 1 lands as **two PRs** plus an **ops checklist**.

## PR A — visual fixes (`fix/mobile-design-audit-visual`)

### A1. Café elevation ramp (the highest-impact fix)

`mobile/src/theme/cafeQuotidien.ts` spreads `MD3LightTheme`/`MD3DarkTheme` but never overrides `colors.elevation.level0–5`, so every elevation-tinted Paper surface renders stock Material lavender/slate-purple: all native stack headers (via `adaptNavigationTheme`, which uses `elevation.level2` for `card` — `AppNavigator.tsx:236`), the theme-picker `Menu`, and the Link-Email `Dialog`. Measured: dark header `#2C2831` vs spec `#241B14`; light header ≈`#EDE9F2` vs café paper.

Fix: add a café-toned `elevation` object to both themes, derived from the existing ramp:

- Light: `level0: 'transparent'`, then steps from paper `#F2EBDD` through card `#E8DEC9` toward muted `#DCCFB4` for level1–5.
- Dark: `level0: 'transparent'`, then `#1A140F` → `#241B14` → slightly lifted warm browns (toward surfaceVariant `#2E2319`) for level1–5.

Exact values chosen at implementation time by compositing café `primary` at MD3's canonical 5/8/11/12/14 % opacities over the theme surface, then hardcoding the resulting flat hexes (same precomputed-flat-hex convention the Duels dark tint table uses). No navigator changes needed — headers, menus, and dialogs pick the fix up automatically.

### A2. Safe-area insets

- `DuelsHubScreen`: the "—— TRIVIA DUELS ——" eyebrow and REFRESH stamp render under the status-bar clock. Add top inset (SafeAreaView edge or `paddingTop: insets.top`).
- `DuelScreen`: close-X, progress segments, and "Q1/5" collide with the status bar. Same fix.
- Signup profile-form screen: the top-right "Login" link overlaps the status-bar icons. Move it below the inset.

### A3. Empty avatar tiles

`UserCard` (Discover), `ConversationCard` (Chats), and the Profile identity card render avatars as blank crema squares, while Edit Profile renders the same account's robot avatar fine — so the asset exists and the card-tile render path is broken (likely a failing/slow `Image` with no fallback). Root-cause and fix the load; additionally render an initial-letter stamp fallback (reuse `stampTint()` + `initialOf()` from `mobile/src/theme/duelTokens.ts`) so a tile is never blank regardless of network state.

### A4. Tab indicator inset

`CafeTabBar` renders the active-tab indicator at `left/right: '20%'` (60 % span). The mock JSX uses `left/right: '30%'` (40 % span); the token sheet's "40 % inset" phrasing is the same thing said loosely. Change to 30 % per side.

### A5. Emoji → design-system rendering

The design system is strictly stroke-icon; the app uses emoji in several places:

- Interest chips (signup step 02 and Edit Profile): drop the emoji entirely — mock chips are plain text, no leading icon.
- Info callouts (Location step 04, Edit Profile avatar note): 💡 → `map-marker-outline`/`information-outline` MCI stroke icon, matching the mock's pin-icon helper box.
- Magic Link hero: 🔗 → `link-variant` icon inside a crema-soft rounded tile (same idiom as the invite-confirmation mock).
- Profile stats/location rows: ⭐ → MCI `star` (or the Stars component), 📍 → `map-marker-outline`.
- Out of scope: emoji inside bot *message content* (server data, e.g. TriviaBot's 🎮).

### PR A verification

- Re-capture the affected screens on the emulator, light + dark, and compare against the mock (headers must measure `#E8DEC9`-family / `#241B14`-family, never lavender).
- `npm run lint`, `tsc`, and Jest in `mobile/`; update `CafeTabBar` tests for the inset change.

## PR B — behavior fixes (`fix/mobile-design-audit-behavior`)

### B1. Error-toast hygiene

Observed: a sticky "API request failed: Session expired" toast that survives navigation and app relaunches; raw `AbortError: Aborted`, `Uncaught (in promise): TypeError: Network request failed`, and a JSON-dumped `WebSocket error: {…}` all surfaced to users.

Fix in the apiClient→toast pipe (locate exact seam at implementation):

- Map known failures instead of dumping them: session expired → silently return to the welcome screen (no toast); network failure → one auto-dismissing "Connection lost" toast, deduplicated; `AbortError` → suppressed entirely; WebSocket errors → `console.error` only (dev), never a user toast.
- Fix whatever makes toasts persist across screens/relaunches (no infinite-duration toasts; queue cleared on auth reset).
- Keep inline `HelperText`/`WarnCallout` as the error idioms for in-flow failures, per the token sheets.

### B2. Back-stack exits the app

Hardware back from Invite (and from Login/Magic Link) exits the app instead of returning to the welcome screen. Fix the navigation so pushed pre-auth screens pop back to `Onboarding`, while preserving the invite gate-off self-skip (`navigation.replace`) behavior.

### B3. Duel screen wedges after a failed answer POST

Observed: answer request failed (transient network error) → the duel stuck permanently on Q1's timeout state with no error surface and no retry; leaving and re-entering returns to the same wedged state. Apply systematic debugging first (reproduce, find where the advance logic assumes a successful POST), then add an explicit in-screen error state with a retry affordance so a duel can always progress or exit cleanly.

### B4. "Play DuelBot" started a live human duel

The hub's "Play DuelBot" button produced a duel labeled `live · QuickFalcon55` (a human account) instead of a bot practice duel. Investigate whether the client omits the bot/practice flag on `POST /api/duels` or the server matchmakes a human despite it. Fix on whichever side is at fault; a server-side fix lands as its own commit (still PR B unless it grows).

### PR B verification

- Jest coverage where the seams allow (toast mapping, duel error-state reducer).
- Manual emulator pass: kill network mid-duel → error state + retry appears; back from Invite returns to welcome; no sticky/raw toasts anywhere in the auth flow.

## Ops checklist (no PR)

1. Deploy current `main` to prod (Contabo, docker-compose.prod.yml flow per `docs/03_hosting/06_hetzner_deployment.md`) so the 30-day `SESSION_TTL_DAYS` default takes effect — prod sessions currently die after 2 h. Deploy only with explicit founder go-ahead.
2. Delete the two audit test accounts via the admin panel: `QuickFalcon55` (dead session; opponent in the wedged duel) and `SmartDragon73`. Their invite codes (`6UWS-39RA`, `VFQT-WXDG`) are consumed — mint replacements if needed.

## Documentation (part of "done")

- PR A: add the "Paper `colors.elevation` must be overridden — stock MD3 purple leaks through headers/menus/dialogs otherwise" gotcha to CLAUDE.md's mobile theme section and `mobile/README.md`.
- PR B: document the error-toast policy (what maps to what) alongside the apiClient notes in CLAUDE.md / `mobile/README.md`.
- Reflect completed work in `docs/00_overview/04_roadmap.md` if the audit fixes are tracked there.

## Out of scope (Phase 2)

Welcome-screen redesign adoption, Location icon-cards, Feed/Discover empty-state treatments, in-body header idiom vs native bars, Terms button row, Paper dialogs replacing native `Alert.alert` (delete-account confirm, ToS/Privacy stubs), canonical age/gender option sets (mock vs `shared/constants` mismatch — needs founder decision), badge-progress section on Profile, tab-bar badge-dot wiring, and any new design work for Login/Magic Link (no mock exists; would start with a Claude Design prompt, asked first per the working agreement).
