# Mobile Anonymous Signup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the mobile (React Native) anonymous-signup flow — `Onboarding → Landing → Terms → POST /api/users/anonymous → MainTabs` — so a new mobile user can create an account (with the 18+ attestation) and obtain a session.

**Architecture:** A new `authApi.createAnonymousUser()` service posts the landing data (incl. `ageAttested: true`) to `POST /api/users/anonymous`; the response's `Set-Cookie` establishes the session automatically via `apiClient`'s cookie manager. `TermsOfServiceScreen` gains a signup branch: when `route.params.userData` is present, ToS-accept calls the service then `setUser(user)` — the `user`-state-driven navigator switch renders `MainTabs`. Two screens (`Landing`, `Terms`) are registered in the unauthenticated stack to make the flow reachable. No server changes.

**Tech Stack:** React Native + React Navigation (stack), react-native-paper, jest (mobile config; no component-render harness), existing `apiClient` (manual cookie management, `/api/users/anonymous` already CSRF-exempt).

## Global Constraints

- The creation request body MUST include `ageAttested: true` (server returns 400 otherwise) and map `lookingFor` → `bio`. No location fields (deferred per spec).
- `TermsOfServiceScreen` keeps its existing behavior when `route.params?.userData` is absent (the authenticated-no-interests stack still navigates to `ProfileSetup`).
- After successful creation: call `setUser(response.user)` and do NOT navigate manually — the navigator's `user`-state switch renders `MainTabs`.
- Mobile `tsc` (`cd mobile && npx tsc --noEmit`) has ~12 PRE-EXISTING errors in unrelated files; your changes must introduce ZERO new errors in the files you touch.
- The working tree has UNRELATED pre-existing uncommitted changes (`CLAUDE.md`, `scripts/generate-trivia-ai.ts`, `server/ai/cliProviders.ts`, `tests/unit/aiCliProviders.test.ts`, `scripts/fill-easy-400*.sh`). Stage ONLY your task's files; NEVER `git add -A`. Do NOT touch `CLAUDE.md`.
- Every commit message ends with the trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- Reference spec: `docs/superpowers/specs/2026-07-03-mobile-anonymous-signup-design.md`.

---

### Task 1: `authApi.createAnonymousUser` service

**Files:**
- Create: `mobile/src/services/authApi.ts`
- Test: `mobile/src/services/authApi.test.ts`

**Interfaces:**
- Consumes: `apiClient` named export from `mobile/src/services/apiClient.ts` (`apiClient.post<T>(endpoint, data)`); `UserWithInterests` type from `@shared/schema`.
- Produces (Tasks 2–3 rely on these exact names):
  - `interface AnonymousSignupData { username: string; ageRange?: string; gender?: string; lookingFor?: string; interests: string[]; ageAttested: boolean; }`
  - `createAnonymousUser(data: AnonymousSignupData): Promise<UserWithInterests>` — exported via `export const authApi = { createAnonymousUser }` AND as a named export of the interface.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/services/authApi.test.ts` (mirrors `mobile/src/services/friendsApi.test.ts` exactly — same mock pattern):

```ts
const mockPost = jest.fn().mockResolvedValue({user: {id: 'u1', username: 'brew_fox'}});
jest.mock('./apiClient', () => ({
  apiClient: {
    post: (...a: any[]) => mockPost(...a),
  },
}));

import {authApi} from './authApi';

beforeEach(() => {
  mockPost.mockClear().mockResolvedValue({user: {id: 'u1', username: 'brew_fox'}});
});

describe('authApi.createAnonymousUser', () => {
  it('POSTs /api/users/anonymous with ageAttested and lookingFor mapped to bio', async () => {
    await authApi.createAnonymousUser({
      username: 'brew_fox',
      ageRange: '26-35',
      gender: 'male',
      lookingFor: 'coffee chats',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'brew_fox',
      ageRange: '26-35',
      gender: 'male',
      bio: 'coffee chats',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
    });
  });

  it('omits undefined optionals but always sends ageAttested', async () => {
    await authApi.createAnonymousUser({
      username: 'quiet_owl',
      interests: ['Music', 'Art'],
      ageAttested: true,
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'quiet_owl',
      ageRange: undefined,
      gender: undefined,
      bio: undefined,
      interests: ['Music', 'Art'],
      ageAttested: true,
    });
  });

  it('returns the user from the response body', async () => {
    const user = await authApi.createAnonymousUser({
      username: 'brew_fox',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
    });
    expect(user).toEqual({id: 'u1', username: 'brew_fox'});
  });

  it('propagates server errors (e.g. 409 duplicate username)', async () => {
    mockPost.mockRejectedValueOnce(new Error('409: Username already taken'));
    await expect(
      authApi.createAnonymousUser({
        username: 'taken_name',
        interests: ['Coffee', 'Tech'],
        ageAttested: true,
      }),
    ).rejects.toThrow('409: Username already taken');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd mobile && npx jest src/services/authApi.test.ts`
Expected: FAIL — `Cannot find module './authApi'`.

- [ ] **Step 3: Write the implementation**

Create `mobile/src/services/authApi.ts` (mirrors `friendsApi.ts` style — named `apiClient` import, typed api object):

```ts
import {apiClient} from './apiClient';
import type {UserWithInterests} from '@shared/schema';

/** Landing-screen payload threaded through Terms to account creation. */
export interface AnonymousSignupData {
  username: string;
  ageRange?: string;
  gender?: string;
  lookingFor?: string;
  interests: string[];
  ageAttested: boolean;
}

/**
 * Create the anonymous account (the only user-creation endpoint; also
 * establishes the session — the response's Set-Cookie is stored by
 * apiClient's cookie manager, so subsequent requests are authenticated).
 * CSRF-exempt (pre-listed in apiClient). The server REQUIRES
 * ageAttested === true and returns 400 otherwise.
 */
async function createAnonymousUser(
  data: AnonymousSignupData,
): Promise<UserWithInterests> {
  const response = await apiClient.post<{user: UserWithInterests}>(
    '/api/users/anonymous',
    {
      username: data.username,
      ageRange: data.ageRange,
      gender: data.gender,
      bio: data.lookingFor,
      interests: data.interests,
      ageAttested: data.ageAttested,
    },
  );
  return response.user;
}

export const authApi = {createAnonymousUser};
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd mobile && npx jest src/services/authApi.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Run the full mobile jest suite + type-check**

Run: `cd mobile && npx jest && npx tsc --noEmit 2>&1 | grep -c "error" || true`
Expected: jest green; tsc shows only the ~12 pre-existing errors, none in `authApi.ts` (`npx tsc --noEmit 2>&1 | grep authApi` → empty).

- [ ] **Step 6: Commit**

```bash
git add mobile/src/services/authApi.ts mobile/src/services/authApi.test.ts
git commit -m "feat(mobile): add authApi.createAnonymousUser service"
```

---

### Task 2: TermsOfServiceScreen signup branch

**Files:**
- Modify: `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx:1-13` (imports, component signature, accept handler) and `:103-117` (accept button loading state)

**Interfaces:**
- Consumes: `authApi.createAnonymousUser(data: AnonymousSignupData)` and `AnonymousSignupData` from Task 1; `useUser()` → `setUser(user: UserWithInterests | null)` from `@contexts/UserContext`; `useRoute` from `@react-navigation/native`.
- Produces: `TermsOfServiceScreen` accepts optional route params `{ userData?: AnonymousSignupData }` — when present, ToS-accept creates the account; when absent, it navigates to `ProfileSetup` exactly as today.

- [ ] **Step 1: Update imports and the accept handler**

In `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx`, replace lines 1–13:

```tsx
import React, {useState} from 'react';
import {View, StyleSheet, ScrollView, Alert} from 'react-native';
import {Button, Text, Checkbox, Surface} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {authApi, type AnonymousSignupData} from '@services/authApi';

type TermsRouteParams = {Terms: {userData?: AnonymousSignupData}};

export function TermsOfServiceScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<TermsRouteParams, 'Terms'>>();
  const {setUser} = useUser();
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const userData = route.params?.userData;

  const handleAccept = async () => {
    if (!userData) {
      // Authenticated-no-interests path (pre-existing behavior): continue to profile setup.
      navigation.navigate('ProfileSetup' as never);
      return;
    }
    // Pre-auth signup path: create the anonymous account (session cookie is
    // set by the response); setUser flips the navigator to MainTabs.
    setSubmitting(true);
    try {
      const user = await authApi.createAnonymousUser(userData);
      setUser(user);
      // No manual navigation — AppNavigator re-renders on user state.
    } catch (error: any) {
      const message: string = error?.message || 'Failed to create your account';
      if (message.includes('409') || message.toLowerCase().includes('already taken')) {
        Alert.alert(
          'Username taken',
          'That username was just taken — go back and generate a new one.',
          [{text: 'OK', onPress: () => navigation.goBack()}],
        );
      } else {
        Alert.alert('Error', message);
      }
      setSubmitting(false);
    }
  };
```

(The rest of the component body — the ScrollView of terms sections and the checkbox — is unchanged.)

- [ ] **Step 2: Add the loading/disabled state to the accept button**

In the Action Buttons block (currently `:103-117`), update the two buttons:

```tsx
          {/* Action Buttons */}
          <View style={styles.actions}>
            <Button
              mode="contained"
              onPress={handleAccept}
              disabled={!accepted || submitting}
              loading={submitting}
              style={styles.button}>
              Accept & Continue
            </Button>
            <Button
              mode="text"
              onPress={() => navigation.goBack()}
              disabled={submitting}
              style={styles.textButton}>
              Decline & Go Back
            </Button>
          </View>
```

- [ ] **Step 3: Verify (type-check + suite; be honest about limits)**

Run: `cd mobile && npx tsc --noEmit 2>&1 | grep -i "TermsOfService" ; npx jest`
Expected: no tsc errors mentioning `TermsOfServiceScreen`; jest suite still green. There is NO component-render harness in mobile (`@testing-library/react-native` is not installed), so this screen is verified by type-check + inspection — do not invent a render test; the service logic is covered by Task 1's tests.

- [ ] **Step 4: Commit**

```bash
git add mobile/src/screens/onboarding/TermsOfServiceScreen.tsx
git commit -m "feat(mobile): create anonymous account on ToS accept (signup branch)"
```

---

### Task 3: Register the flow in the navigator

**Files:**
- Modify: `mobile/src/navigation/AppNavigator.tsx:18-24` (import) and `:246-273` (unauthenticated stack)
- Modify: `mobile/src/screens/auth/LandingContainer.tsx:23` (route name)

**Interfaces:**
- Consumes: `LandingContainer` (exported from `@screens/auth`, `mobile/src/screens/auth/index.ts`); `TermsOfServiceScreen` (already imported at `AppNavigator.tsx:27`); Task 2's `Terms` route-param contract (`{ userData?: AnonymousSignupData }`).
- Produces: unauthenticated routes `Landing` and `Terms`, making `Onboarding → Landing → Terms` reachable (OnboardingScreen already navigates to `'Landing'` at `OnboardingScreen.tsx:18`).

- [ ] **Step 1: Import LandingContainer in AppNavigator**

In `mobile/src/navigation/AppNavigator.tsx`, extend the auth-screens import block (after line 19's `OnboardingScreen` import):

```tsx
import {OnboardingScreen} from '@screens/auth/OnboardingScreen';
import {LandingContainer} from '@screens/auth/LandingContainer';
```

- [ ] **Step 2: Register `Landing` + `Terms` in the unauthenticated stack**

In the `!user` branch (currently `:246-273`), add two screens directly after the `Onboarding` registration:

```tsx
            <Stack.Screen name="Onboarding" component={OnboardingScreen} />
            <Stack.Screen name="Landing" component={LandingContainer} />
            <Stack.Screen
              name="Terms"
              component={TermsOfServiceScreen}
              options={{headerShown: true, title: 'Terms of Service'}}
            />
```

(The authenticated-no-interests stack's own `TermsOfService`/`ProfileSetup` registrations at `:277-287` are left untouched — different `user`-state branch, never mounted simultaneously.)

- [ ] **Step 3: Point LandingContainer at the new route**

In `mobile/src/screens/auth/LandingContainer.tsx:23`, change the navigate target:

```tsx
      // Navigate to Terms of Service (unauthenticated signup flow)
      // @ts-ignore - navigation types
      navigation.navigate('Terms', {
        userData,
      });
```

- [ ] **Step 4: Verify**

Run: `cd mobile && npx tsc --noEmit 2>&1 | grep -iE "AppNavigator|LandingContainer" ; npx jest`
Expected: no tsc errors in the two touched files; jest green. Manual on-device pass (when an emulator is available): Onboarding → "Start Brewing" → Landing (pick 2+ interests, tick 18+) → Terms → Accept → lands in MainTabs; relaunch stays logged in (cookie + `GET /api/users/me`). Cannot be run in this environment — state exactly what you verified.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/navigation/AppNavigator.tsx mobile/src/screens/auth/LandingContainer.tsx
git commit -m "feat(mobile): register Landing/Terms routes — anonymous signup reachable"
```

---

### Task 4: Documentation

**Files:**
- Modify: `docs/01_development/02_repo_structure.md` (new file `mobile/src/services/authApi.ts`)
- Modify: `docs/superpowers/specs/2026-07-03-mobile-anonymous-signup-design.md` (mark implemented)
- Do NOT touch `CLAUDE.md` (has the user's pending edits; a one-line `authApi.ts` mention under the Mobile services list is deferred to the user).

- [ ] **Step 1: Repo-structure doc**

In `docs/01_development/02_repo_structure.md`, find the mobile services listing (grep for `apiClient.ts` or `friendsApi.ts`) and add, in the file's existing style, a line for `mobile/src/services/authApi.ts` — "anonymous account creation (`createAnonymousUser` → `POST /api/users/anonymous`, sends `ageAttested`; establishes the session cookie)".

- [ ] **Step 2: Spec cross-ref**

At the top of `docs/superpowers/specs/2026-07-03-mobile-anonymous-signup-design.md`, change the Status line to:

```markdown
- **Status:** Implemented per `docs/superpowers/plans/2026-07-03-mobile-anonymous-signup.md` (manual on-device verification pending)
```

- [ ] **Step 3: Commit**

```bash
git add docs/01_development/02_repo_structure.md docs/superpowers/specs/2026-07-03-mobile-anonymous-signup-design.md
git commit -m "docs: mobile anonymous-signup wiring"
```

---

## Notes / out of scope

- **Email `Register`/`Login` screens** still point at nonexistent endpoints (`/api/register`, `/api/login`) — pre-existing, out of scope (spec §7).
- **Location at signup** — deferred; collected in-app later (spec §2 decision).
- **`ProfileSetupScreen`** — bypassed for new anonymous users (created with interests → `needsProfileSetup` false); untouched.
- **On-device verification** is the one end-to-end check this environment can't run; it's listed in Task 3 Step 4 and the spec's Status line stays "manual verification pending" until done.
