# Mobile Invite Gate + Play Closed Beta — Design Spec

**Date:** 2026-07-10
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Builds on:** `2026-06-13-invite-gate-design.md` (server gate), `2026-07-10-invite-request-flow-design.md` (request → review → auto-email, shipped to prod 2026-07-10)

---

## 1. Goal & Context

The server-side invite gate and the self-serve request flow are live on prod
(coffeeshop.chat, gate ON). The React Native app has **zero invite handling**: signup runs
`Onboarding → Landing → Terms → POST /api/users/anonymous`, which the gate rejects — Android
signups dead-end today. This sub-project (2 of 2 for the Android beta):

1. Adds the **invite-code entry step** and the **request-an-invitation form** to the RN app,
   reusing the existing public endpoints (`/api/invite/required|validate|request`).
2. Makes the Android app **Play-uploadable**: real release signing (it currently signs release
   builds with the **debug keystore** — `mobile/android/app/build.gradle:111` — which Play
   rejects), version bump, signed `.aab`.
3. Produces a **founder checklist** for Google Play: account registration (none exists yet),
   closed-testing track, 18+ content rating, reviewer access.

### Success criteria
- With the gate ON (prod), a fresh Android install can: enter a valid code → complete signup;
  or submit an invitation request (email + 18+ attestation) and see the generic confirmation.
- With the gate OFF, the invite screen skips itself — flow identical to today.
- A signed release `.aab` exists, built with a founder-held upload keystore (no secrets in git).
- The founder has a step-by-step Play Console checklist through to a live closed-testing track.
- A **web ↔ mobile discrepancy report** exists (see §3) with every divergence triaged.

### Founder decisions (recorded)
- **Placement:** dedicated `InviteScreen`, first in the flow (mirrors web; fail-closed).
- **Play account:** none yet — registration ($25, identity verification, and the new-personal-
  account requirement of a 14-day / 12-tester closed test before production access) goes in
  the checklist as a prelude.
- **Build scope:** includes the signed AAB. Keystore generation and credentials are
  founder-executed and founder-held; the repo gets only the gradle wiring (reads from
  `~/.gradle/gradle.properties`, falls back to debug signing for dev builds).
- **Analysis first:** the implementation plan's Task 1 is a detailed RN codebase analysis
  **including a web↔mobile parity audit** (founder-requested; see §3).

### Out of scope (YAGNI)
- iOS/TestFlight (separate later effort; the invite code/screens are platform-neutral).
- Fixing parity-audit findings that don't block the invite/beta flow (they get triaged and
  logged, not fixed here).
- Store listing polish (screenshots/graphics) and the optional Claude Design mobile pass.
- Deep links for pre-filled invite codes.

---

## 2. Architecture

Mobile units (mirroring web + existing mobile patterns):

1. **`mobile/src/services/inviteApi.ts`** — typed helpers over the existing `apiClient`:
   `required(): Promise<boolean>` (fail-closed: any error ⇒ `true`),
   `validate(code): Promise<boolean>`,
   `request({ email, message?, ageAttested }): Promise<void>` (generic 200; 429 surfaced
   distinctly). Jest tests mirror `authApi.test.ts` (mocked `apiClient`).
2. **`mobile/src/screens/auth/InviteScreen.tsx`** — react-native-paper port of the web
   `InviteStep`: code input (auto-capitalize, `ABCD-1234` placeholder) + toggleable
   "Request an invitation" branch (email, optional message ≤500, 18+ checkbox, submit →
   in-place generic confirmation; 429 gets its own friendly copy). On mount, checks
   `required()`; when the gate is off it immediately replaces itself with `Landing`.
   On a valid code → `navigate('Landing', { inviteCode })`.
3. **Navigation** (`mobile/src/navigation/AppNavigator.tsx`): register `Invite` in the
   unauthenticated stack; `OnboardingScreen`'s "Start Brewing" targets `Invite` instead of
   `Landing`.
4. **Code threading:** `inviteCode?: string` added to `AnonymousSignupData`
   (`mobile/src/services/authApi.ts`) and to the `POST /api/users/anonymous` body;
   `LandingContainer` accepts the route param and forwards it inside `userData` to `Terms`.
   No other signature changes.
5. **Gate-error recovery** (`TermsOfServiceScreen`): the server can reject at creation time
   even after a successful validate (single-use code claimed by someone else in between, or
   revoked). Map that specific rejection to an alert ("That invite code is no longer valid")
   whose dismissal navigates back to `Invite`; other errors keep today's handling.

Play-readiness units:

6. **Release signing** (`mobile/android/app/build.gradle`): a `release` signingConfig that
   reads `COFFEESHOP_UPLOAD_STORE_FILE/_STORE_PASSWORD/_KEY_ALIAS/_KEY_PASSWORD` from gradle
   properties; when unset, falls back to the debug keystore (dev builds keep working; CI/dev
   machines need no secrets). `versionCode` 2, `versionName "1.1"`. Exact founder-run
   `keytool` command documented; secrets live in `~/.gradle/gradle.properties` only.
7. **Founder Play checklist** (new `docs/01_development/07_play_store_release.md`, linked from
   `docs/main.md` and `docs/01_development/05_mobile_app.md`; `mobile/README.md` links to it):
   registration prelude → app creation
   (`com.coffeeshopmobile`) → closed-testing track + tester list → content rating (18+) →
   Data Safety form (location, messages, the app's actual collection) → **App access: a
   working reviewer invite code** (known rejection trap) → child-safety policy link
   (`/child-safety`) → upload `.aab` → rollout. Includes the 14-day/12-tester production
   prerequisite for new personal accounts.

---

## 3. Task 1: RN codebase analysis + web↔mobile parity audit (plan requirement)

The implementation plan's first task is analysis, not code. Deliverable: a findings file
(`.superpowers/sdd/rn-analysis.md`) that later tasks consume, with two sections:

**A. RN internals (verify/correct this spec's assertions):** the unauthenticated navigation
stack and exact screen hand-offs; `apiClient` (cookie jar, CSRF handling, base URLs incl. the
`10.0.2.2` dev mapping and `USE_PRODUCTION_SERVER`); `authApi`/`AnonymousSignupData` threading;
the `@shared` babel-vs-tsconfig dual mapping (value imports need `mobile/src/types/` mirrors —
does anything new here trip it?); react-native-paper theming conventions; Jest setup and the
service-test mock pattern; Android build files (signing, versioning, package id, SDK levels,
Play Integrity gradle property).

**B. Web ↔ mobile discrepancy audit (founder-requested):** walk the WEB client's actual
flows — onboarding step order (invite → terms → location), the fail-closed invite check,
18+ attestation placement(s), ToS acceptance mechanics, error copy/states, post-signup
landing, and any adjacent auth surfaces (login, magic link, register) — side-by-side with the
RN screens, and record **every divergence**: flow order, missing/extra steps, different
validation or server calls, stale payloads, copy drift, and design-language drift (paper
defaults vs Café Quotidien). Each finding is triaged into exactly one bucket:
- **BLOCKING** — breaks or contradicts the invite/beta flow → fixed inside this sub-project
  (becomes an explicit fix task or folds into an existing one);
- **LOGGED** — real divergence, out of scope → appended to `docs/00_overview/04_roadmap.md`
  (or the backlog section the KB uses) in the docs task, so nothing is silently dropped.

The analysis is read-only; if it contradicts this spec (e.g. a screen hand-off differs), the
plan's later tasks defer to the analysis file, and material contradictions stop for a
controller decision rather than improvising.

---

## 4. Data flow

```
OnboardingScreen ("Start Brewing")
  → InviteScreen
      mount: GET /api/invite/required  (error ⇒ treat as required — fail closed)
      required=false → replace with Landing (no inviteCode)
      code path:   POST /api/invite/validate → valid → navigate Landing {inviteCode}
      request path: POST /api/invite/request {email, message?, ageAttested:true}
                    → generic confirmation (terminal state on this screen)
  → LandingContainer (profile + 18+ attestation) → Terms {userData incl. inviteCode}
  → authApi.createAnonymousUser(userData)  [body now carries inviteCode]
      gate rejection (invalid/claimed code) → alert → back to InviteScreen
      success → session cookie stored → MainTabs
```

## 5. Error handling

- `required()` fail-closed (network error shows the gate — never silently open).
- Validate failure: inline error, input preserved (web parity).
- Request submit: 400 → inline "valid email + 18+ confirmation required" copy; 429 → "too many
  requests" copy; network → "could not submit, try again". Success replaces the form.
- Creation-time gate rejection → alert + return to `Invite` (see §2.5).
- All copy mirrors the web wording (single source for the beta's voice).

## 6. Testing

- **Jest (mobile):** `inviteApi` unit tests (mocked `apiClient`, incl. fail-closed
  `required()`); `authApi` test extended for `inviteCode` in the POST body.
- **Static:** `mobile` lint (`ESLINT_USE_FLAT_CONFIG=false`, per gotcha) + `npx tsc` clean.
- **Manual on-device (documented in `mobile/README.md`, like the Play Integrity checklist):**
  gate ON against prod: real code → signup; bad code → inline error; request form →
  confirmation + row appears in the admin queue; gate-off skip verified against a local dev
  server with the gate disabled; release `.aab` installs and runs (signed build smoke test).
- **No RN E2E harness exists** — the end-to-end path stays manual (existing repo reality).

## 7. Documentation touchpoints (same change, per CLAUDE.md)

- `mobile/README.md` — invite-gate section + on-device verification checklist + AAB build.
- Play checklist doc (new, §2.7: `docs/01_development/07_play_store_release.md`) + `docs/main.md` index entry.
- `docs/01_development/02_repo_structure.md` — new mobile files.
- `docs/00_overview/04_roadmap.md` — Android beta status + LOGGED parity findings.
- `CLAUDE.md` — mobile section: invite screen + release-signing gradle properties (names only,
  never values).
