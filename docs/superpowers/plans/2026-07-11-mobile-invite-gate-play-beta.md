# Mobile Invite Gate + Play Closed Beta Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the invite-code gate + request-an-invitation form to the React Native app and make the Android app Play-uploadable (real release signing, signed AAB, founder Play checklist).

**Architecture:** Task 1 is analysis-only — a detailed RN codebase read plus a web↔mobile parity audit whose findings file later tasks consume. Then: a typed `inviteApi` service over the existing `apiClient`; code threading through the existing `Landing → Terms → createAnonymousUser` flow; a new paper-styled `InviteScreen` first in the unauthenticated stack; gradle release-signing wiring (founder-held keystore, debug fallback); docs + Play checklist.

**Tech Stack:** React Native 0.7x (bare, NOT Expo), react-native-paper, React Navigation, Jest (service tests with mocked `apiClient`), Gradle/AGP, existing prod API at coffeeshop.chat.

**Spec:** `docs/superpowers/specs/2026-07-10-mobile-invite-gate-play-beta-design.md`

## Global Constraints

- Server contract (live in prod, do not change): `GET /api/invite/required` → `{ required: boolean }`; `POST /api/invite/validate` `{ code }` → `{ valid: boolean }`; `POST /api/invite/request` `{ email, message?, ageAttested: true }` → generic `200 { message }`, `400` invalid, `429` rate-limited; `POST /api/users/anonymous` with gate on rejects a missing/invalid `inviteCode` with `403 { message: 'A valid invite code is required.' }`.
- **Fail-closed**: any error reading `/api/invite/required` means the gate IS shown.
- Error/UI copy mirrors the web `InviteStep` verbatim: "That invite code is not valid. Check it and try again." / "Don't have a code? Request an invitation" / "Thanks — if your request is approved you'll receive an invitation by email." / "I confirm I am 18 or older."
- Mobile lint MUST run as `npm run lint` from `mobile/` (the `ESLINT_USE_FLAT_CONFIG=false` prefix is in the script — never run bare `eslint` from the repo root on mobile files). Typecheck: `npx tsc --noEmit` from `mobile/`.
- Jest: run from `mobile/` with `npm test -- <pattern>`.
- No secrets in git: keystore file + passwords live outside the repo (`~/.gradle/gradle.properties`); the repo carries only property names.
- `@shared` gotcha: mobile VALUE imports from `@shared/*` need a mirror in `mobile/src/types/` (babel maps there at runtime). This plan's new code imports only TYPES from `@shared` (or nothing) — do not add a value import without a mirror.
- Where the Task-1 analysis file contradicts this plan's code snippets (paths, hand-offs, prop names), the analysis file wins; a material contradiction (different flow shape) is reported BLOCKED, not improvised around.
- Commit after every task from the repo root (`git add mobile/... docs/...`).

---

### Task 1: RN codebase analysis + web↔mobile parity audit (analysis-only, NO code changes)

**Files:**
- Create: `.superpowers/sdd/rn-analysis.md` (git-ignored scratch — the deliverable later tasks Read)
- Modify: none. Read-only everywhere else.

**Interfaces:**
- Produces: `rn-analysis.md` with EXACTLY these top-level sections: `## A. RN internals`, `## B. Web↔mobile parity audit`, `## C. Contradictions with the spec/plan`, `## D. Triage summary` (BLOCKING vs LOGGED lists). Later tasks Read this file first.

- [ ] **Step 1: Read the RN app — verify/correct every assertion below and document in §A**

Read, at minimum: `mobile/src/navigation/AppNavigator.tsx` (full unauthenticated stack + how `user` state flips stacks), `mobile/src/screens/auth/OnboardingScreen.tsx`, `LandingContainer.tsx`, `LandingScreen.tsx`, `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx`, `mobile/src/services/apiClient.ts` (base URLs incl. `10.0.2.2` + `USE_PRODUCTION_SERVER`, cookie manager, `getCsrfToken` behavior when unauthenticated, the `csrfExemptEndpoints` list at ~line 170), `authApi.ts`, one paper screen for styling conventions (e.g. `LandingScreen.tsx`), `mobile/babel.config.js` + `mobile/tsconfig.json` (`@shared` dual mapping), `mobile/src/types/constants.ts` (mirror pattern), `mobile/jest` config in `mobile/package.json` or `jest.config`, `mobile/android/app/build.gradle` + `mobile/android/gradle.properties` (signing, versionCode/Name, package id, SDK levels, `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER`).

Document in §A: the exact screen hand-off chain with prop/param names; whether an unauthenticated `POST` through `apiClient` breaks or proceeds when `/api/csrf-token` 401s (read the code path — this decides whether Task 2's exempt-list addition is hygiene or a hard requirement, record which); current release signing state; anything that invalidates the plan's snippets.

- [ ] **Step 2: Walk the WEB flows and audit parity — document in §B**

Read: `client/src/components/onboarding/OnboardingFlow.tsx` (step order: invite → terms → location; fail-closed check), `client/src/components/onboarding/InviteStep.tsx` (copy, states, request form), `client/src/pages/home.tsx` signup wiring, and the web auth pages (`login`, magic link) at skim depth. Compare against the RN screens read in Step 1.

Record EVERY divergence as a table row: `| # | Area | Web behavior | Mobile behavior | Severity |` where Severity ∈ **BLOCKING** (breaks/contradicts the invite/beta flow — e.g. mobile missing the invite step entirely, attestation absent where web requires it) or **LOGGED** (real divergence, out of scope — flow-order differences, copy drift, paper-vs-Café-Quotidien design drift, the `docs/main.md` "(Expo)" error, stale ToS text hardcoded in `TermsOfServiceScreen` vs web's server-fetched `/api/tos`, etc.). Do not fix anything.

- [ ] **Step 3: Write §C and §D**

§C: any place the spec/plan snippets don't match reality (file:line + what differs). §D: the BLOCKING list (each mapped to the plan task that will absorb it, or "needs new task") and the LOGGED list (verbatim lines ready to paste into the roadmap in Task 6).

- [ ] **Step 4: Report**

No commit (scratch file only). Report DONE with: §D summary counts, and CONCERNS if any BLOCKING finding has no absorbing task.

---

### Task 2: `inviteApi` service + CSRF-exempt entries (TDD)

**Files:**
- Create: `mobile/src/services/inviteApi.ts`
- Modify: `mobile/src/services/apiClient.ts` (~line 170, `csrfExemptEndpoints` array)
- Test: `mobile/src/services/inviteApi.test.ts`

**Interfaces:**
- Consumes: `apiClient.get<T>(endpoint)`, `apiClient.post<T>(endpoint, data)`; Task 1's §A verdict on the unauthenticated-CSRF path.
- Produces: `inviteApi.required(): Promise<boolean>`; `inviteApi.validate(code: string): Promise<boolean>`; `inviteApi.request(data: { email: string; message?: string; ageAttested: true }): Promise<void>`; exported class `InviteRequestRateLimitError extends Error`. Task 4 imports all of these.

- [ ] **Step 1: Read `.superpowers/sdd/rn-analysis.md` §A** (CSRF verdict + any apiClient corrections).

- [ ] **Step 2: Write the failing tests**

Create `mobile/src/services/inviteApi.test.ts`:

```ts
const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('./apiClient', () => ({
  apiClient: {
    get: (...a: any[]) => mockGet(...a),
    post: (...a: any[]) => mockPost(...a),
  },
}));

import {inviteApi, InviteRequestRateLimitError} from './inviteApi';

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

describe('inviteApi.required', () => {
  it('returns the server flag when reachable', async () => {
    mockGet.mockResolvedValue({required: false});
    expect(await inviteApi.required()).toBe(false);
    expect(mockGet).toHaveBeenCalledWith('/api/invite/required');
  });
  it('FAILS CLOSED: any error means the gate is required', async () => {
    mockGet.mockRejectedValue(new Error('network down'));
    expect(await inviteApi.required()).toBe(true);
  });
  it('fails closed on a malformed body too', async () => {
    mockGet.mockResolvedValue({});
    expect(await inviteApi.required()).toBe(true);
  });
});

describe('inviteApi.validate', () => {
  it('POSTs the code and returns valid', async () => {
    mockPost.mockResolvedValue({valid: true});
    expect(await inviteApi.validate('ABCD-1234')).toBe(true);
    expect(mockPost).toHaveBeenCalledWith('/api/invite/validate', {code: 'ABCD-1234'});
  });
  it('returns false on error (treat as not valid, never throw into the UI)', async () => {
    mockPost.mockRejectedValue(new Error('500: boom'));
    expect(await inviteApi.validate('ABCD-1234')).toBe(false);
  });
});

describe('inviteApi.request', () => {
  it('POSTs email + attestation (message optional)', async () => {
    mockPost.mockResolvedValue({message: 'Thanks'});
    await inviteApi.request({email: 'a@b.co', ageAttested: true});
    expect(mockPost).toHaveBeenCalledWith('/api/invite/request', {
      email: 'a@b.co',
      message: undefined,
      ageAttested: true,
    });
  });
  it('maps a 429 to InviteRequestRateLimitError', async () => {
    mockPost.mockRejectedValue(new Error('429: Too many requests. Please try again later.'));
    await expect(inviteApi.request({email: 'a@b.co', ageAttested: true})).rejects.toBeInstanceOf(
      InviteRequestRateLimitError,
    );
  });
  it('propagates other errors unchanged', async () => {
    mockPost.mockRejectedValue(new Error('400: A valid email and 18+ confirmation are required'));
    await expect(inviteApi.request({email: 'nope', ageAttested: true})).rejects.toThrow('400');
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run (from `mobile/`): `npm test -- inviteApi`
Expected: FAIL — cannot resolve `./inviteApi`.

- [ ] **Step 4: Implement**

Create `mobile/src/services/inviteApi.ts`:

```ts
import {apiClient} from './apiClient';

/** Thrown when POST /api/invite/request is rate-limited (3/hour/IP). */
export class InviteRequestRateLimitError extends Error {
  constructor() {
    super('Too many requests from your connection. Please try again later.');
    this.name = 'InviteRequestRateLimitError';
  }
}

/**
 * Whether the closed-beta invite gate is on. FAIL-CLOSED: any error (network,
 * malformed body) reports the gate as required — the invite screen must never
 * silently open because the flag was unreadable.
 */
async function required(): Promise<boolean> {
  try {
    const res = await apiClient.get<{required?: boolean}>('/api/invite/required');
    return res?.required !== false;
  } catch {
    return true;
  }
}

/** Read-only validity check (no consume). Errors report "not valid" — the UI shows the inline retry copy. */
async function validate(code: string): Promise<boolean> {
  try {
    const res = await apiClient.post<{valid?: boolean}>('/api/invite/validate', {code});
    return res?.valid === true;
  } catch {
    return false;
  }
}

/**
 * Self-serve invitation request. The server always answers a generic 200
 * (anti-enumeration) — resolving means "submitted", nothing more. 429 is
 * surfaced as InviteRequestRateLimitError so the screen can show its own copy.
 */
async function request(data: {email: string; message?: string; ageAttested: true}): Promise<void> {
  try {
    await apiClient.post('/api/invite/request', {
      email: data.email,
      message: data.message,
      ageAttested: data.ageAttested,
    });
  } catch (error: any) {
    if (String(error?.message ?? '').startsWith('429')) {
      throw new InviteRequestRateLimitError();
    }
    throw error;
  }
}

export const inviteApi = {required, validate, request};
```

NOTE: match the 429-detection to how `apiClient` actually formats error messages (Task 1 §A records it; `authApi.test.ts` shows the `'409: ...'` shape, so `startsWith('429')` is expected to be right — adjust BOTH the test and the check together if the analysis says otherwise, and note it in your report).

In `mobile/src/services/apiClient.ts`, extend the exempt list (unauthenticated endpoints; no CSRF token exists pre-signup):

```ts
    const csrfExemptEndpoints = [
      '/api/users/anonymous',
      '/api/register',
      '/api/login',
      '/api/send-magic-link',
      '/api/auth/login',
      '/api/auth/magic-link',
      '/api/invite/validate',
      '/api/invite/request',
    ];
```

- [ ] **Step 5: Run tests to verify they pass**

Run (from `mobile/`): `npm test -- inviteApi`
Expected: PASS (8 tests). Also `npm test -- apiClient` still PASS (no regression).

- [ ] **Step 6: Lint + typecheck + commit**

Run (from `mobile/`): `npm run lint && npx tsc --noEmit`
Expected: clean (pre-existing warnings allowed, no new ones).

```bash
git add mobile/src/services/inviteApi.ts mobile/src/services/inviteApi.test.ts mobile/src/services/apiClient.ts
git commit -m "feat(mobile): inviteApi service (fail-closed required, validate, request)"
```

---

### Task 3: Thread `inviteCode` through signup + creation-time gate recovery (TDD)

**Files:**
- Modify: `mobile/src/services/authApi.ts` (add `inviteCode` to `AnonymousSignupData` + POST body)
- Modify: `mobile/src/screens/auth/LandingContainer.tsx` (accept route param, forward inside `userData`)
- Modify: `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` (map the gate 403 to an alert that returns to `Invite`)
- Test: `mobile/src/services/authApi.test.ts` (extend)

**Interfaces:**
- Consumes: existing `AnonymousSignupData`, `authApi.createAnonymousUser`, `LandingContainer`'s `handleStartBrewing`, Terms' error mapping (`'409'`/'already taken' branch exists — same pattern).
- Produces: `AnonymousSignupData.inviteCode?: string`; `LandingContainer` reads `route.params?.inviteCode`; server gate rejection (`message` contains `'403'` AND `'invite code'`) alerts "Invite code no longer valid" and navigates to `'Invite'`. Task 4's screen navigates `Landing` with `{inviteCode}`.

- [ ] **Step 1: Write the failing test**

Append to `mobile/src/services/authApi.test.ts` inside the existing describe:

```ts
  it('includes inviteCode in the body when provided (closed-beta gate)', async () => {
    await authApi.createAnonymousUser({
      username: 'gated_fox',
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: 'ABCD-1234',
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'gated_fox',
      ageRange: undefined,
      gender: undefined,
      bio: undefined,
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: 'ABCD-1234',
    });
  });
```

NOTE: this changes the expected body of the two EXISTING assertions (they now must include `inviteCode: undefined`). Update those two `toHaveBeenCalledWith` blocks in the same edit — that is the point of the shared-shape assertion style.

- [ ] **Step 2: Run test to verify it fails**

Run (from `mobile/`): `npm test -- authApi`
Expected: FAIL — new test's body mismatch (`inviteCode` missing).

- [ ] **Step 3: Implement threading**

`mobile/src/services/authApi.ts` — add to the interface and the POST body:

```ts
export interface AnonymousSignupData {
  username: string;
  ageRange?: string;
  gender?: string;
  lookingFor?: string;
  interests: string[];
  ageAttested: boolean;
  /** Closed-beta invite code (validated upstream by InviteScreen); omitted when the gate is off. */
  inviteCode?: string;
}
```

and in `createAnonymousUser`'s `apiClient.post` body add `inviteCode: data.inviteCode,` after `ageAttested`.

`mobile/src/screens/auth/LandingContainer.tsx` — read the param and forward it:

```ts
import React, {useState} from 'react';
import {Alert} from 'react-native';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {LandingScreen} from './LandingScreen';

type LandingRouteParams = {Landing: {inviteCode?: string}};

export function LandingContainer() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<LandingRouteParams, 'Landing'>>();
  const inviteCode = route.params?.inviteCode;
  const [, setLoading] = useState(false);

  const handleStartBrewing = async (userData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
  }) => {
    setLoading(true);
    try {
      // Navigate to Terms of Service (unauthenticated signup flow); the invite
      // code rides along inside userData so Terms -> createAnonymousUser carries it.
      // @ts-ignore - navigation types
      navigation.navigate('Terms', {
        userData: {...userData, inviteCode},
      });
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to proceed');
    } finally {
      setLoading(false);
    }
  };

  const handleShowLogin = () => {
    navigation.navigate('Login' as never);
  };

  return (
    <LandingScreen onStartBrewing={handleStartBrewing} onShowLogin={handleShowLogin} />
  );
}

export default LandingContainer;
```

`mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` — in `handleAccept`'s catch, add the gate branch BEFORE the generic alert (keep the existing 409 branch first):

```ts
      } else if (message.includes('403') && message.toLowerCase().includes('invite code')) {
        // Single-use codes can be claimed/revoked between validation and signup.
        Alert.alert(
          'Invite code no longer valid',
          'That invite code has already been used or revoked. Please enter a different code.',
          [{text: 'OK', onPress: () => navigation.navigate('Invite' as never)}],
        );
      } else {
```

- [ ] **Step 4: Run tests to verify they pass**

Run (from `mobile/`): `npm test -- authApi`
Expected: PASS (5 tests, incl. the two updated bodies).

- [ ] **Step 5: Lint + typecheck + commit**

Run (from `mobile/`): `npm run lint && npx tsc --noEmit`
Expected: clean. NOTE: `navigation.navigate('Invite' as never)` typechecks before Task 4 registers the route (route names are strings at this layer) — the manual flow test happens in Task 4.

```bash
git add mobile/src/services/authApi.ts mobile/src/services/authApi.test.ts mobile/src/screens/auth/LandingContainer.tsx mobile/src/screens/onboarding/TermsOfServiceScreen.tsx
git commit -m "feat(mobile): thread inviteCode through signup + gate-rejection recovery"
```

---

### Task 4: `InviteScreen` + navigation wiring

**Files:**
- Create: `mobile/src/screens/auth/InviteScreen.tsx`
- Modify: `mobile/src/screens/auth/index.ts` (export it)
- Modify: `mobile/src/navigation/AppNavigator.tsx` (register `Invite` in the unauthenticated stack, ~line 248)
- Modify: `mobile/src/screens/auth/OnboardingScreen.tsx` (~line 17: `handleStartBrewing` targets `'Invite'`)

**Interfaces:**
- Consumes: `inviteApi` + `InviteRequestRateLimitError` (Task 2); navigation route `'Landing'` accepting `{inviteCode?: string}` (Task 3).
- Produces: route `'Invite'` (Task 3's recovery alert navigates to it).

No component-test infra exists for screens (repo reality; service logic was tested in Task 2) — verification is typecheck + lint + the manual flow in Step 4.

- [ ] **Step 1: Create the screen**

Create `mobile/src/screens/auth/InviteScreen.tsx`:

```tsx
import React, {useEffect, useState} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView} from 'react-native';
import {Text, TextInput, Button, Checkbox, Surface, ActivityIndicator} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {inviteApi, InviteRequestRateLimitError} from '@services/inviteApi';

/**
 * Closed-beta gate, first screen of the signup flow (mirrors the web InviteStep).
 * Fail-closed: shows the gate unless the server explicitly reports it off, in
 * which case it replaces itself with Landing so the flow matches an open beta.
 */
export function InviteScreen() {
  const navigation = useNavigation();
  const [checkingGate, setCheckingGate] = useState(true);

  // Code-entry state
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [validating, setValidating] = useState(false);

  // Request-an-invitation state
  const [requesting, setRequesting] = useState(false);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [ageAttested, setAgeAttested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestDone, setRequestDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    inviteApi.required().then(required => {
      if (cancelled) {
        return;
      }
      if (required) {
        setCheckingGate(false);
      } else {
        // Gate off -> this screen has no job; replace so back doesn't return here.
        // @ts-ignore - navigation types
        navigation.replace('Landing', {});
      }
    });
    return () => {
      cancelled = true;
    };
  }, [navigation]);

  const submitCode = async () => {
    setCodeError('');
    setValidating(true);
    const valid = await inviteApi.validate(code.trim());
    setValidating(false);
    if (valid) {
      // @ts-ignore - navigation types
      navigation.navigate('Landing', {inviteCode: code.trim()});
    } else {
      setCodeError('That invite code is not valid. Check it and try again.');
    }
  };

  const submitRequest = async () => {
    setRequestError('');
    setSubmitting(true);
    try {
      await inviteApi.request({
        email: email.trim(),
        message: message.trim() || undefined,
        ageAttested: true,
      });
      setRequestDone(true);
    } catch (error) {
      if (error instanceof InviteRequestRateLimitError) {
        setRequestError('Too many requests from your connection. Please try again later.');
      } else {
        setRequestError('Please enter a valid email address and confirm you are 18 or older.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (checkingGate) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Surface style={styles.surface} elevation={1}>
          <Text variant="headlineMedium" style={styles.title}>
            You're invited
          </Text>
          <Text variant="bodyMedium" style={styles.subtitle}>
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </Text>

          <TextInput
            mode="outlined"
            value={code}
            onChangeText={setCode}
            placeholder="ABCD-1234"
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.codeInput}
            testID="input-invite-code"
          />
          {!!codeError && (
            <Text variant="bodySmall" style={styles.error}>
              {codeError}
            </Text>
          )}
          <Button
            mode="contained"
            onPress={submitCode}
            disabled={!code.trim() || validating}
            loading={validating}
            style={styles.button}
            testID="button-validate-code">
            Continue
          </Button>

          {requestDone ? (
            <Text variant="bodyMedium" style={styles.confirmation} testID="text-request-confirmation">
              Thanks — if your request is approved you'll receive an invitation by email.
            </Text>
          ) : requesting ? (
            <View style={styles.requestBox}>
              <Text variant="titleSmall" style={styles.requestTitle}>
                Request an invitation
              </Text>
              <TextInput
                mode="outlined"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.field}
                testID="input-request-email"
              />
              <TextInput
                mode="outlined"
                value={message}
                onChangeText={t => setMessage(t.slice(0, 500))}
                placeholder="How did you hear about us? (optional)"
                multiline
                numberOfLines={2}
                style={styles.field}
                testID="input-request-message"
              />
              <View style={styles.checkboxRow}>
                <Checkbox
                  status={ageAttested ? 'checked' : 'unchecked'}
                  onPress={() => setAgeAttested(v => !v)}
                  testID="checkbox-request-age"
                />
                <Text variant="bodyMedium" style={styles.checkboxLabel}>
                  I confirm I am 18 or older.
                </Text>
              </View>
              {!!requestError && (
                <Text variant="bodySmall" style={styles.error}>
                  {requestError}
                </Text>
              )}
              <Button
                mode="contained-tonal"
                onPress={submitRequest}
                disabled={!email.trim() || !ageAttested || submitting}
                loading={submitting}
                style={styles.button}
                testID="button-submit-request">
                Send request
              </Button>
            </View>
          ) : (
            <Button
              mode="text"
              onPress={() => setRequesting(true)}
              style={styles.requestLink}
              testID="button-show-request-form">
              Don't have a code? Request an invitation
            </Button>
          )}
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  loading: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 12, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20, opacity: 0.8},
  codeInput: {textAlign: 'center', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace'},
  button: {marginTop: 12},
  error: {color: '#B3261E', marginTop: 6},
  confirmation: {marginTop: 20, opacity: 0.8},
  requestBox: {marginTop: 20},
  requestTitle: {marginBottom: 10},
  field: {marginBottom: 10},
  checkboxRow: {flexDirection: 'row', alignItems: 'center'},
  checkboxLabel: {flexShrink: 1},
  requestLink: {marginTop: 14},
});
```

- [ ] **Step 2: Wire navigation**

`mobile/src/screens/auth/index.ts` — add `export {InviteScreen} from './InviteScreen';` alongside the existing exports.

`mobile/src/navigation/AppNavigator.tsx` — import `InviteScreen` with the other auth screens and register it as the entry to the signup path, directly after `Onboarding`:

```tsx
            <Stack.Screen name="Onboarding" component={OnboardingScreen} />
            <Stack.Screen name="Invite" component={InviteScreen} />
            <Stack.Screen name="Landing" component={LandingContainer} />
```

`mobile/src/screens/auth/OnboardingScreen.tsx` (~line 17):

```ts
  // Closed-beta: the invite gate is the first step of anonymous signup. The
  // screen self-skips to Landing when the server reports the gate off.
  const handleStartBrewing = () => {
    navigation.navigate('Invite' as never);
  };
```

- [ ] **Step 3: Lint + typecheck**

Run (from `mobile/`): `npm run lint && npx tsc --noEmit`
Expected: clean. If `navigation.replace` types complain beyond the `@ts-ignore`, match the file's existing `as never` idiom.

- [ ] **Step 4: Manual flow verification (emulator/device, dev server)**

Terminal A (repo root): `INVITE_GATE_ENABLED=true npm run dev` (server on the port from `.env` — 5001 on this machine; Android emulator reaches it as `10.0.2.2:<port>`; if `apiClient`'s dev base URL says `5000`, follow the Task-1 analysis note on which port the app actually targets and align the dev server with it, e.g. `PORT=5000`).
Terminal B (`mobile/`): `npm run start` then `npm run android`.
Mint a test code (repo root): `DATABASE_URL=<dev db url from .env> npx tsx scripts/mintInviteCodes.ts --count 1 --label "mobile-test"`.

Verify and record in the report: Start Brewing → Invite screen appears; bad code → inline error; request form → confirmation (row lands in dev admin queue); valid code → Landing → Terms → account created (MainTabs); relaunch with `INVITE_GATE_ENABLED` unset → Invite screen self-skips to Landing. Screenshots optional but useful.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/screens/auth/InviteScreen.tsx mobile/src/screens/auth/index.ts mobile/src/navigation/AppNavigator.tsx mobile/src/screens/auth/OnboardingScreen.tsx
git commit -m "feat(mobile): invite gate screen + request-an-invitation form, first in signup flow"
```

---

### Task 5: Release signing (founder keystore) + version bump + AAB

**Files:**
- Modify: `mobile/android/app/build.gradle` (signingConfigs ~line 96, buildTypes ~line 106, versionCode/Name ~line 92)
- Modify: `mobile/README.md` (release-build section)

**Interfaces:**
- Consumes: Task 1 §A's record of the current signing block.
- Produces: `bundleRelease` signed with the founder's upload key when `COFFEESHOP_UPLOAD_STORE_FILE` is configured; debug-signed otherwise (dev unchanged).

- [ ] **Step 1: Gradle wiring**

In `mobile/android/app/build.gradle` — bump the version and replace the release signing fallback:

```gradle
        versionCode 2
        versionName "1.1"
```

```gradle
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
        release {
            // Founder-held upload keystore. Credentials come from gradle
            // properties (e.g. ~/.gradle/gradle.properties) and are NEVER
            // committed. When unset, release falls back to debug signing so
            // dev machines and CI can still build.
            if (project.hasProperty('COFFEESHOP_UPLOAD_STORE_FILE')) {
                storeFile file(COFFEESHOP_UPLOAD_STORE_FILE)
                storePassword COFFEESHOP_UPLOAD_STORE_PASSWORD
                keyAlias COFFEESHOP_UPLOAD_KEY_ALIAS
                keyPassword COFFEESHOP_UPLOAD_KEY_PASSWORD
            }
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig project.hasProperty('COFFEESHOP_UPLOAD_STORE_FILE')
                ? signingConfigs.release
                : signingConfigs.debug
            minifyEnabled enableProguardInReleaseBuilds
            proguardFiles getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro"
        }
    }
```

IMPORTANT: adapt to the file's ACTUAL current blocks (Task 1 §A records them — e.g. keep any existing `debug` block content and `buildTypes` extras verbatim; only the release signing selection and version change). Gradle ternary syntax: if AGP complains, use an if/else assignment inside `afterEvaluate` — but try the ternary first; it is valid Groovy.

- [ ] **Step 2: Verify the debug fallback still builds**

Run (from `mobile/android/`): `./gradlew :app:assembleRelease -x lint 2>&1 | tail -5`
Expected: `BUILD SUCCESSFUL` (debug-signed fallback; no keystore configured on this machine).

- [ ] **Step 3: STOP — founder generates the keystore (do not do this yourself)**

Report DONE_WITH_CONCERNS if reached non-interactively. The controller relays to the founder:

```bash
keytool -genkeypair -v -keystore ~/keystores/coffeeshop-upload.keystore \
  -alias coffeeshop-upload -keyalg RSA -keysize 2048 -validity 10000
# then add to ~/.gradle/gradle.properties (NOT the repo):
COFFEESHOP_UPLOAD_STORE_FILE=/Users/<you>/keystores/coffeeshop-upload.keystore
COFFEESHOP_UPLOAD_STORE_PASSWORD=<store password>
COFFEESHOP_UPLOAD_KEY_ALIAS=coffeeshop-upload
COFFEESHOP_UPLOAD_KEY_PASSWORD=<key password>
```

Back up the keystore file + passwords somewhere durable (losing an upload key is recoverable via Play's key-reset process, but painful).

- [ ] **Step 4: Signed bundle (after the founder confirms the properties are set)**

Run (from `mobile/android/`): `./gradlew :app:bundleRelease 2>&1 | tail -5`
Expected: `BUILD SUCCESSFUL`; artifact at `mobile/android/app/build/outputs/bundle/release/app-release.aab`.
Verify the signer: `keytool -printcert -jarfile app/build/outputs/bundle/release/app-release.aab | head -5` shows the `coffeeshop-upload` cert (NOT `androiddebugkey`).

- [ ] **Step 5: Document + commit**

Add a "Release build (Android)" section to `mobile/README.md`: the four gradle property names, the keytool command, `./gradlew :app:bundleRelease`, artifact path, and the debug-fallback behavior. Never include actual passwords.

```bash
git add mobile/android/app/build.gradle mobile/README.md
git commit -m "build(android): founder-held release signing + v1.1 (versionCode 2)"
```

---

### Task 6: Play checklist doc + KB docs + LOGGED parity findings

**Files:**
- Create: `docs/01_development/07_play_store_release.md`
- Modify: `docs/main.md` (index entry under 01_development)
- Modify: `docs/01_development/05_mobile_app.md` (link + invite-gate section)
- Modify: `docs/01_development/02_repo_structure.md` (new mobile files)
- Modify: `docs/00_overview/04_roadmap.md` (Android beta status + the LOGGED findings from Task 1 §D, verbatim)
- Modify: `mobile/README.md` (invite-gate on-device verification checklist — mirror the Play Integrity checklist's style)
- Modify: `CLAUDE.md` (Mobile section: InviteScreen/inviteApi line; the four signing property NAMES)

**Interfaces:**
- Consumes: Task 1 §D LOGGED list; everything shipped in Tasks 2–5.

- [ ] **Step 1: Write `docs/01_development/07_play_store_release.md`**

Sections, concrete and founder-executable:
1. **Account prelude (no account exists yet):** register at play.google.com/console ($25 one-time), complete identity verification (can take days), note: personal accounts created after Nov 2023 must run a closed test with **at least 12 testers for 14 consecutive days** before applying for production access — closed testing itself is available immediately.
2. **Create the app:** name "CoffeeShop.chat", default language, App or Game → App, Free. Package id `com.coffeeshopmobile` is fixed at first upload — cannot change later.
3. **Closed testing track:** Testing → Closed testing → create track "beta"; add a tester email list; testers join via the opt-in link; releases need review (usually hours–days for new accounts).
4. **App content (all required before review):** Privacy policy URL `https://coffeeshop.chat/privacy`; **App access → "All or some functionality is restricted" → add credentials: a working invite code** (mint a dedicated one: `DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --count 1 --label "play-review"` against PROD — and re-mint whenever it gets consumed; a stale code is the classic rejection); Content rating questionnaire → answer honestly (user-generated content, chat, location sharing) → expect 18+; Target audience: 18+ only, not appealing to children; Data safety form: collects location (approximate+precise, required, not shared), messages (app functionality), email (optional, account management) — deletion path exists (`/api/users/me` + in-app); News app: No; COVID: No; Government app: No.
5. **Child safety standards** (Social/Dating category requirement): published CSAE policy URL `https://coffeeshop.chat/child-safety`, in-app reporting exists, point of contact.
6. **Upload:** the signed `.aab` from Task 5 → closed track → release notes → roll out to testers.
7. **Production later:** the 12-tester/14-day gate, then production access application.

- [ ] **Step 2: KB touch-ups**

- `docs/main.md`: add `- [07 Play Store Release](./01_development/07_play_store_release.md)` under the 01_development list.
- `docs/01_development/05_mobile_app.md`: short "Closed-beta invite gate" section (InviteScreen first in signup, fail-closed `required()`, code threaded to `POST /api/users/anonymous`, request form mirrors web) + link to the release doc. Also correct "(Expo)" to bare React Native if it appears here or in `docs/main.md` (it does in main.md:6 — LOGGED finding, fix is one word).
- `docs/01_development/02_repo_structure.md`: `mobile/src/services/inviteApi.ts`, `mobile/src/screens/auth/InviteScreen.tsx`.
- `docs/00_overview/04_roadmap.md`: Android closed beta = in progress (code done, Play account pending); append Task 1 §D LOGGED findings verbatim under a "Mobile/web parity backlog" heading.
- `mobile/README.md`: "Invite gate — on-device verification" checklist (the Task 4 Step 4 script, condensed).
- `CLAUDE.md` Mobile section: one line for the invite gate files; one line naming the `COFFEESHOP_UPLOAD_*` gradle properties (names only).

- [ ] **Step 3: Full verification + commit**

Run (from `mobile/`): `npm test && npm run lint && npx tsc --noEmit` — all clean.
Run (repo root): `npm test` — server suite untouched, still green.

```bash
git add docs/ mobile/README.md CLAUDE.md
git commit -m "docs(mobile): Play release checklist, invite-gate docs, parity backlog"
```
