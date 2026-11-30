# Mobile Web-Parity Fixes (Live ToS, Location Step, Dev Targeting, Design Prompt) — Design Spec

**Date:** 2026-07-11
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Builds on:** the web↔mobile parity audit (sub-project 2, Task 1; LOGGED findings recorded in
`docs/00_overview/04_roadmap.md` "Mobile/web parity backlog") and PR #86
(`feature/mobile-invite-gate`) — **merging PR #86 is a prerequisite; the work branches from
`main` after that merge.**

---

## 1. Goal & Context

The parity audit found six web↔mobile divergences. One ("(Expo)" doc error) is fixed; one
(design-language drift) needs Claude Design, not engineering invention. This sub-project fixes
the three engineering gaps and produces the Claude Design prompt:

1. **Live ToS** — mobile's `TermsOfServiceScreen` hardcodes a JSX summary; users accept text
   that has drifted from the canonical, versioned `client/public/TOS.md` (now Beta-1.1).
2. **Location step** — mobile signup collects no location, so mobile users have no discovery
   location (the app's core feature). Web collects it in onboarding (GPS / city / anywhere).
3. **Dev targeting** — `apiClient.ts` and `WebSocketContext.tsx` each hardcode dev port 5000
   and `USE_PRODUCTION_SERVER = true`; local testing needs two undocumented edits.
4. **Design prompt** — a theme-faithful Claude Design prompt for the mobile auth/onboarding
   screens (founder runs it; implementing the export is a later sub-project).

### Success criteria
- Terms screen shows the live `/TOS.md` content (with footer links to Terms / Privacy / Child
  Safety); offline it falls back to the current summary with an explicit "summary" notice —
  signup never hard-blocks on connectivity.
- Signup flow is `Onboarding → Invite → Landing → Terms (accept) → Location → create`; the
  chosen `latitude/longitude/country/city` ride in `POST /api/users/anonymous` (server already
  accepts them — `server/routes.ts:1349`). "Anywhere" sends nulls. Discovery works for a
  fresh mobile signup that granted GPS or picked a city.
- Local-dev targeting is one documented flip in one config module; defaults unchanged (prod).
- `docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md` exists, matching the
  house prompt style, scoped to exactly: Onboarding, Invite, Landing, Terms, Location.

### Founder decisions (recorded)
- **Account creation moves one screen later** (Terms-accept no longer creates; Location does) —
  mirrors web's invite → terms → location → create order and closes the flow-order finding.
- **GPS permission requested contextually** — only when the user taps "use my location" on the
  Location screen (Play-review-friendly), never at app start.
- **Markdown rendering** via `react-native-markdown-display` (small pure-JS dep; no WebView).
- All four audit items in one sub-project; design implementation deferred to the export.

### Out of scope (YAGNI)
- Implementing the Claude Design export (later sub-project).
- iOS location permission plumbing beyond what `react-native-geolocation-service` already
  handles (Android is the beta target; keep iOS code paths compiling).
- Post-signup location editing (already exists in `EditProfileScreen`).
- Caching/bundling the ToS offline beyond the summary fallback.

---

## 2. Architecture

1. **`mobile/src/services/tosApi.ts`** — `fetchTos(): Promise<string>` GETs
   `${API_BASE_URL}/TOS.md` (static asset, no auth/cookies; plain `fetch`, not `apiClient` —
   no CSRF/session semantics apply). Throws on non-200/network; caller owns the fallback.
   Jest tests (mocked fetch).
2. **`TermsOfServiceScreen`** — on mount, `fetchTos()`; loading state; success renders via
   `react-native-markdown-display`; failure renders the existing hardcoded summary prefixed
   with a visible notice ("Summary — the full Terms are at coffeeshop.chat/terms").
   Footer links (Terms / Privacy / Child Safety → `Linking.openURL` to the website) mirror
   web's pre-accept footer. **Accept no longer creates the account**: it navigates
   `Location` with the threaded `userData` (invite code included).
3. **`mobile/src/screens/onboarding/LocationScreen.tsx`** — reuses `LocationSelector`
   (`LocationData = {type: 'gps'|'city'|'none', latitude?, longitude?, city?, country?}`).
   GPS branch requests the runtime permission via `react-native-geolocation-service` when
   tapped; denial falls back to the selector with an inline note (user can still pick a city
   or "anywhere"). A "Start brewing" CTA calls `authApi.createAnonymousUser({...userData,
   ...location fields})` — the creation call and its error handling (409 username, 403 invite
   code, generic) MOVE here from Terms, preserving the existing recovery behaviors verbatim
   (403 → back to Invite; 409 → back to Landing).
4. **`AnonymousSignupData`** gains `latitude?: number; longitude?: number; country?: string;
   city?: string` — passed through to the POST body (web parity; names match the server's
   destructuring).
5. **`mobile/src/config/devServer.ts`** — single source for local-dev targeting:
   `USE_PRODUCTION_SERVER` (default `true`) and `DEV_SERVER_PORT` (default `5001`, matching
   the repo's `.env`). `apiClient.ts` and `WebSocketContext.tsx` both consume it (removes the
   duplicated literals). `mobile/README.md` documents the one-flip workflow.
6. **`docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md`** — Claude Design
   prompt: Café Quotidien-faithful, five screens, states enumerated (loading, errors,
   request-form confirmation, permission-denied), react-native-paper constraint stated,
   copy frozen (strings are contract — web-verbatim where shared).

## 3. Error handling

- ToS fetch failure → summary fallback + notice (never blocks; matches "fail-soft docs,
  fail-closed gates" house posture).
- GPS permission denied / position error → inline note, selector still usable; "anywhere"
  always available. No dead ends.
- Creation-time errors keep today's mapped behaviors, relocated with the call.
- Navigation: Location is registered in the unauthenticated stack; back from Location returns
  to Terms (acceptance state preserved in route params — re-accepting is not required).

## 4. Testing

- Jest: `tosApi` (success/failure), `authApi` payload extension (location fields present/
  absent), any extracted pure helpers.
- Static: mobile lint + tsc to the established bar (0 errors in touched files).
- Manual emulator walkthrough: full five-screen flow with (a) GPS grant, (b) GPS deny → city,
  (c) "anywhere"; ToS renders live content online and the fallback with airplane mode;
  discovery shows the new user at the chosen location (server check).
- Server suite untouched (no server changes).

## 5. Documentation touchpoints

- `mobile/README.md` — dev-targeting flip; updated on-device checklist (five-screen flow).
- `docs/01_development/05_mobile_app.md` — flow description update.
- `docs/00_overview/04_roadmap.md` — strike the four resolved parity-backlog items (leave
  design-drift open until the export is implemented; note the prompt exists).
- `docs/01_development/02_repo_structure.md` — new files.
- `CLAUDE.md` — mobile section: LocationScreen/tosApi/devServer config lines.
