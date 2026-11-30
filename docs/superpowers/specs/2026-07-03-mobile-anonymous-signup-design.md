# Mobile Anonymous Signup — Design

- **Status:** Implemented per `docs/superpowers/plans/2026-07-03-mobile-anonymous-signup.md` (manual on-device verification pending)
- **Date:** 2026-07-03
- **Scope:** Wire up the mobile (React Native) anonymous-signup flow so a brand-new user can create an account and obtain a session — making the mobile 18+ attestation checkbox functional and giving mobile parity with the web anonymous-first model.
- **Not in scope:** The broken email `Register`/`Login` screens; location collection at signup; any server changes.

---

## 1. Context — mobile onboarding is dead for new users

The web app is anonymous-first: `client/src/pages/home.tsx` collects landing data, calls `POST /api/users/anonymous` once (which creates the user **and** sets the httpOnly `sessionToken` cookie), stores the user, and renders the main app. Mobile has the *screens* for an equivalent flow but they are disconnected:

- `OnboardingScreen` ("Start Brewing") navigates to `'Landing'`, but **`Landing` is not registered** in `AppNavigator.tsx` → dead navigation.
- Nothing in `mobile/` calls `POST /api/users/anonymous` (the only user-creation endpoint). The string appears only in `apiClient.ts`'s CSRF-exempt list.
- `LandingContainer` navigates to `TermsOfService` with `{ userData }`, but `TermsOfServiceScreen` **ignores route params** and navigates to `ProfileSetup` with nothing — the landing data is dropped.
- `ProfileSetupScreen` assumes an already-authenticated session (its `PUT /api/users/profile` / `PATCH /api/users/me` would 401 for a new user).
- `TermsOfService`/`ProfileSetup` are registered only in the *authenticated-with-no-interests* stack — unreachable from the unauthenticated `Onboarding`/`Landing` screens.

**Net:** a brand-new mobile user has no working path to a session; the 18+ checkbox added earlier sits on an unreachable screen.

Mobile auth mechanics (relevant, unchanged by this work): auth rides on the httpOnly `sessionToken` **cookie**, which `apiClient` manages manually via `CookieManager` (attaches it on requests, stores `Set-Cookie` from responses). `UserContext` persists only the `user` object (AsyncStorage key `'user'`); `isAuthenticated = !!user`; on launch it loads the user and validates via `GET /api/users/me` (cookie-authenticated). So establishing the session cookie once — via `/api/users/anonymous` — is the missing piece; no token-storage changes are needed.

## 2. Goal

`Onboarding → Landing → Terms → (create account) → MainTabs`, with the account created by a single `POST /api/users/anonymous` call carrying the landing data (including `ageAttested: true`). Consent-before-account: both the 18+ attestation (Landing) and ToS acceptance (Terms) gate creation.

## 3. Flow & navigation

- **`AppNavigator.tsx`** — register two screens in the **unauthenticated** stack (`!user`): `Landing` → `LandingContainer`, and `Terms` → `TermsOfServiceScreen`. The pre-auth flow becomes reachable: `Onboarding → Landing → Terms`.
- The existing authenticated-no-interests stack (its own `TermsOfService` + `ProfileSetup`) is **left as-is**. New anonymous users are created *with* interests, so `!user.interests?.length` is false and the navigator renders `MainTabs` directly — that stack (and `ProfileSetupScreen`) is simply bypassed for this flow. The unauthenticated `Terms` route and the authenticated stack's existing `TermsOfService` route both render `TermsOfServiceScreen`, but they never render simultaneously (different `user`-state branches) and the screen keys its post-accept behavior on whether `route.params.userData` was passed (see §4).
- **Transition:** on successful creation, `setUser(user)` flips `isAuthenticated` → the navigator unmounts the unauthenticated stack and mounts `MainTabs` (mirrors web `home.tsx`: `setUser` → main app).

## 4. Account creation + data threading

- **New service** `mobile/src/services/authApi.ts` → `createAnonymousUser(payload): Promise<{ user: User }>`. Posts `POST /api/users/anonymous` via `apiClient.post` (already in the CSRF-exempt list, so no CSRF token) with body:
  ```ts
  { username, ageRange, gender, bio: lookingFor, interests, ageAttested: true }
  ```
  (No location — deferred.) The response's `Set-Cookie` is stored by `apiClient` automatically; the function returns `{ user }` from the response body. One responsibility, unit-testable in isolation.
- **`LandingContainer`** — forwards `userData` (`{ username, ageRange, gender, lookingFor, interests, ageAttested }`). Point it at the new unauthenticated `Terms` route: `navigation.navigate('Terms', { userData })` (it currently targets `'TermsOfService'`).
- **`TermsOfServiceScreen`** — branch on `route.params?.userData` (currently dropped entirely):
  - **Pre-auth signup path (userData present):** on ToS-accept, show a loading/disabled state, call `createAnonymousUser(userData)`, then `setUser(response.user)`. Do **not** navigate manually — the `setUser`-driven navigator switch renders `MainTabs`.
  - **Existing authenticated-no-interests path (no userData):** keep the current behavior (`navigation.navigate('ProfileSetup')`).
  - Keying on `userData` lets the one screen serve both routes without breaking the pre-existing path.

## 5. Error handling

`createAnonymousUser` surfaces server errors to `TermsOfServiceScreen`:
- **409** (`DUPLICATE_USERNAME`) → alert "That username was just taken — go back and regenerate", return the user to `Landing` (where `generateUsername` can produce a new one).
- **400** (bad age/data) → alert the server message; stay on `Terms`.
- **Network/timeout** → alert; re-enable the accept button for retry.
The accept button is disabled while the request is in flight (no double-submit). `ageAttested: true` is guaranteed in the body because Landing's `canProceed` already requires the 18+ box.

## 6. Testing

- **Unit (jest, `mobile/`):** `createAnonymousUser` — mock `apiClient.post`, assert it calls `/api/users/anonymous` with a body containing `ageAttested: true`, the mapped `bio`, and the interests; assert it returns the response `user` and propagates a `409`/`400`/network error.
- **Component:** a `TermsOfServiceScreen` test — accept with `route.params.userData` → `createAnonymousUser` called with that data → `setUser` called with the returned user; and an error path (409) shows an alert and doesn't call `setUser`.
- **Manual (on-device):** full flow Onboarding → Landing (tick 18+, pick interests) → Terms (accept) → lands in MainTabs; relaunch stays logged in (cookie + `GET /api/users/me`). No RN E2E harness exists, so the end-to-end path is manual.

## 7. Non-goals / follow-ups

- **Email `Register`/`Login` screens** (`RegisterScreen` → nonexistent `POST /api/register`; `LoginScreen` → nonexistent `POST /api/login`; real is `/api/auth/login`) — **out of scope**, a separate pre-existing breakage. They still 404; the `Onboarding` screen's Login/Register buttons are left as-is. Worth a follow-up to either repoint/build them or hide them.
- **Location at signup** — deferred; the app collects location in-app when location features are used.
- **`ProfileSetupScreen`** — bypassed by the new flow; left untouched (may still serve other paths).

## 8. Existing-code touchpoints (indicative, for the plan)

- `mobile/src/navigation/AppNavigator.tsx` — register `Landing` + `Terms` in the unauthenticated stack (near the existing `Onboarding` registration).
- `mobile/src/screens/auth/LandingContainer.tsx` — ensure it navigates to the registered `Terms` route with `{ userData }`.
- `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` — read `route.params.userData`; call `createAnonymousUser` + `setUser` on accept; loading + error states.
- `mobile/src/services/authApi.ts` — **new**: `createAnonymousUser`.
- `mobile/src/services/apiClient.ts` — reference only (cookie handling + CSRF-exempt list already include `/api/users/anonymous`).
- `mobile/src/contexts/UserContext.tsx` — reference only (`setUser` drives auth state; no change).
- Reference model: `client/src/pages/home.tsx` (web anonymous creation) and server `POST /api/users/anonymous` (`server/routes.ts:1304`, body incl. `ageAttested`, response `{ user, sessionToken }`, sets the cookie).
