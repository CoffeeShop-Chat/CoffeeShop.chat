# Mobile Web-Parity Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the engineering parity gaps from the audit — live ToS on mobile, a location step in signup (with account creation moved after it), one-flip dev targeting — plus the Claude Design prompt for the mobile auth/onboarding screens.

**Architecture:** A `devServer` config module unifies the duplicated dev-URL literals; a `tosApi` service + markdown renderer make the Terms screen show the canonical `/TOS.md` (summary fallback offline); a new `LocationScreen` (wrapping the existing self-contained `LocationSelector`) slots between Terms and account creation, and the creation call + its error recoveries move there; the design prompt is a doc following the house style in `docs/design/`.

**Tech Stack:** React Native (bare), react-native-paper, `react-native-geolocation-service` (already installed, used inside `LocationSelector`), NEW dep `react-native-markdown-display` (pure JS), Jest, React Navigation stack v7.

**Spec:** `docs/superpowers/specs/2026-07-11-mobile-web-parity-design.md`
**Base:** `main` AFTER PR #86's merge (`9b959c9`) — the flow being modified is `Onboarding → Invite → Landing → Terms`.

## Global Constraints

- Signup flow after this plan: `Onboarding → Invite → Landing → Terms (accept) → Location → create`. Terms-accept NO LONGER creates the account; the Location screen's CTA does. All existing creation-error recoveries move verbatim: message contains `'409'`/'already taken' → alert → back to Landing; `'403'` + `'invite code'` → alert → `navigate('Invite')`; else generic alert.
- The authenticated-no-interests Terms path (no `userData` → `ProfileSetup`) must remain untouched.
- ToS fetch failure NEVER blocks signup — fallback to the existing hardcoded summary with a visible notice.
- "Anywhere" sends `latitude/longitude/country/city` as ABSENT (undefined) fields — do not send explicit nulls; the server treats missing as no-location (web sends nulls, but mobile's `apiClient.post` JSON-serializes undefined away, which is equivalent server-side).
- Defaults unchanged for release behavior: `USE_PRODUCTION_SERVER` stays `true`; only the dev-only port default changes 5000 → 5001 (matches the repo `.env`).
- Run from `mobile/`: `npm test -- <pattern>`, `npm run lint`, `npx tsc --noEmit`. Bar: 0 errors in touched files; mobile has PRE-EXISTING tsc errors in AudioPlayer/LocationSelector/MessageBubble/useAudioPlayer and 1 pre-existing AsyncStorage Jest suite failure — neither may grow.
- Commit after every task from the repo root.

---

### Task 1: `devServer` config module (one-flip local targeting)

**Files:**
- Create: `mobile/src/config/devServer.ts`
- Modify: `mobile/src/services/apiClient.ts:1-23` (consume config; export `API_BASE_URL`)
- Modify: `mobile/src/contexts/WebSocketContext.tsx:160-170` (consume config)
- Modify: `mobile/README.md` (document the flip)

**Interfaces:**
- Produces: `USE_PRODUCTION_SERVER: boolean`, `DEV_SERVER_PORT: number` from `@/config/devServer` (match the import style used for `config/features.ts`); `API_BASE_URL` exported from `mobile/src/services/apiClient.ts` (Task 2's `tosApi` imports it).

- [ ] **Step 1: Create the config**

```ts
/**
 * Local-dev server targeting (single source — apiClient AND WebSocketContext
 * both consume this; never duplicate these literals elsewhere).
 *
 * Release builds ALWAYS hit production regardless of these values.
 * To test a dev build against a local server:
 *   1. Set USE_PRODUCTION_SERVER = false
 *   2. Start the server on DEV_SERVER_PORT (repo root):
 *        PORT=5001 INVITE_GATE_ENABLED=true npm run dev
 *   (Android emulator reaches the host as 10.0.2.2; iOS simulator as localhost.)
 * Revert before committing — dev builds default to production on purpose so
 * an unconfigured checkout behaves like the shipped app.
 */
export const USE_PRODUCTION_SERVER = true;
export const DEV_SERVER_PORT = 5001;
```

- [ ] **Step 2: Consume it in `apiClient.ts`**

Replace the module-top block (current lines ~7-23: the `USE_PRODUCTION_SERVER` const, `getDevBaseUrl()`, and `API_BASE_URL`) with:

```ts
import {USE_PRODUCTION_SERVER, DEV_SERVER_PORT} from '../config/devServer';

// Android emulator: 10.0.2.2 maps to the host machine's localhost.
// iOS simulator: can use localhost directly.
const getDevBaseUrl = () => {
  if (Platform.OS === 'android') {
    return `http://10.0.2.2:${DEV_SERVER_PORT}`;
  }
  return `http://localhost:${DEV_SERVER_PORT}`;
};

export const API_BASE_URL =
  __DEV__ && !USE_PRODUCTION_SERVER ? getDevBaseUrl() : 'https://coffeeshop.chat';
```

(Keep the existing `Platform` import; keep everything below unchanged — the class still uses `API_BASE_URL`.)

- [ ] **Step 3: Consume it in `WebSocketContext.tsx`**

Replace the dev WS URL block (~lines 160-170) so the host/port derive from the same config:

```ts
        const getDevWsUrl = () => {
          if (Platform.OS === 'android') {
            return `ws://10.0.2.2:${DEV_SERVER_PORT}/ws`;
          }
          return `ws://localhost:${DEV_SERVER_PORT}/ws`;
        };
        const baseWsUrl =
          __DEV__ && !USE_PRODUCTION_SERVER ? getDevWsUrl() : 'wss://coffeeshop.chat/ws';
```

Add the import `import {USE_PRODUCTION_SERVER, DEV_SERVER_PORT} from '../config/devServer';` (adjust relative path to match the file's existing import style). NOTE: the current code gates the dev URL on `__DEV__` only — adding `!USE_PRODUCTION_SERVER` makes WS consistent with HTTP (both hit prod by default in dev builds); this is the intended behavior change.

- [ ] **Step 4: Verify + document + commit**

Run (from `mobile/`): `npm test -- apiClient && npm run lint && npx tsc --noEmit`
Expected: apiClient tests pass; 0 errors in touched files.

`mobile/README.md`: replace any instructions that say "edit apiClient.ts / port 5000" (there is a local-testing note in the invite-gate section) with the one-flip `config/devServer.ts` workflow shown in Step 1's comment.

```bash
git add mobile/src/config/devServer.ts mobile/src/services/apiClient.ts mobile/src/contexts/WebSocketContext.tsx mobile/README.md
git commit -m "refactor(mobile): one-flip dev-server targeting via config/devServer"
```

---

### Task 2: Live ToS on the Terms screen (TDD for the service)

**Files:**
- Create: `mobile/src/services/tosApi.ts`
- Test: `mobile/src/services/tosApi.test.ts`
- Modify: `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` (fetch + markdown render + fallback + footer links; acceptance mechanics and `handleAccept` UNCHANGED in this task)
- Modify: `mobile/package.json` (+ lockfile) via `npm install react-native-markdown-display`

**Interfaces:**
- Consumes: `API_BASE_URL` from `mobile/src/services/apiClient.ts` (Task 1).
- Produces: `fetchTos(): Promise<string>` — resolves the raw markdown of the canonical ToS; throws on non-200 or network error (caller owns the fallback).

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/services/tosApi.test.ts`:

```ts
jest.mock('./apiClient', () => ({
  API_BASE_URL: 'https://example.test',
}));

import {fetchTos} from './tosApi';

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

describe('fetchTos', () => {
  it('GETs {API_BASE_URL}/TOS.md and returns the markdown text', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('# TERMS OF SERVICE'),
    });
    global.fetch = mockFetch as any;
    await expect(fetchTos()).resolves.toBe('# TERMS OF SERVICE');
    expect(mockFetch).toHaveBeenCalledWith('https://example.test/TOS.md');
  });
  it('throws on a non-200 response', async () => {
    global.fetch = jest.fn().mockResolvedValue({ok: false, status: 404}) as any;
    await expect(fetchTos()).rejects.toThrow('404');
  });
  it('propagates network errors', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('Network request failed')) as any;
    await expect(fetchTos()).rejects.toThrow('Network request failed');
  });
  it('throws on empty content (a blank ToS must not be renderable as accepted terms)', async () => {
    global.fetch = jest.fn().mockResolvedValue({ok: true, text: () => Promise.resolve('  ')}) as any;
    await expect(fetchTos()).rejects.toThrow('empty');
  });
});
```

- [ ] **Step 2: Run to verify RED**

Run (from `mobile/`): `npm test -- tosApi`
Expected: FAIL — cannot resolve `./tosApi`.

- [ ] **Step 3: Implement the service + install the renderer**

Create `mobile/src/services/tosApi.ts`:

```ts
import {API_BASE_URL} from './apiClient';

/**
 * Fetch the canonical Terms of Service markdown — the SAME document the web
 * client renders (client/public/TOS.md, served statically at /TOS.md). Plain
 * fetch on purpose: it's a public static asset; no cookies/CSRF semantics.
 * Throws on any failure — the Terms screen owns the summary fallback.
 */
export async function fetchTos(): Promise<string> {
  const res = await fetch(`${API_BASE_URL}/TOS.md`);
  if (!res.ok) {
    throw new Error(`Failed to fetch ToS: ${res.status}`);
  }
  const text = await res.text();
  if (!text.trim()) {
    throw new Error('Failed to fetch ToS: empty document');
  }
  return text;
}
```

Install the renderer (from `mobile/`): `npm install react-native-markdown-display`
(Pure-JS — no pod install / gradle change; Metro reload is enough.)

- [ ] **Step 4: Run to verify GREEN**

Run (from `mobile/`): `npm test -- tosApi`
Expected: PASS (4 tests).

- [ ] **Step 5: Wire the Terms screen**

In `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx`:

1. Add imports: `Markdown` (default export of `react-native-markdown-display`), `Linking` (react-native), `ActivityIndicator` (react-native-paper), `fetchTos` from `@services/tosApi`, and `useEffect`.
2. Add state + fetch-on-mount:

```ts
  const [tosContent, setTosContent] = useState<string | null>(null);
  const [tosLoading, setTosLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetchTos()
      .then(md => {
        if (!cancelled) {
          setTosContent(md);
        }
      })
      .catch(() => {
        // Offline / server unreachable: fall back to the built-in summary —
        // signup must never hard-block on connectivity (spec §3).
        if (!cancelled) {
          setTosContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTosLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);
```

3. In the terms-content `<ScrollView style={styles.termsScroll} ...>`, replace the body with a three-way render, keeping the ENTIRE existing hardcoded JSX as the fallback branch (wrap it unmodified):

```tsx
            {tosLoading ? (
              <ActivityIndicator style={styles.tosLoader} />
            ) : tosContent ? (
              <Markdown>{tosContent}</Markdown>
            ) : (
              <>
                <Text variant="bodySmall" style={styles.summaryNotice}>
                  Summary — couldn't load the full Terms. The complete, current
                  Terms are at coffeeshop.chat/terms.
                </Text>
                {/* ...existing hardcoded sections, byte-identical... */}
              </>
            )}
```

4. Below the acceptance checkbox (before the button), add the footer links mirroring web's pre-accept footer:

```tsx
          <Text variant="bodySmall" style={styles.footerLinks}>
            By continuing you confirm you are 18+ and accept our{' '}
            <Text style={{color: theme.colors.primary}} onPress={() => Linking.openURL('https://coffeeshop.chat/terms')}>Terms</Text>,{' '}
            <Text style={{color: theme.colors.primary}} onPress={() => Linking.openURL('https://coffeeshop.chat/privacy')}>Privacy Policy</Text>, and{' '}
            <Text style={{color: theme.colors.primary}} onPress={() => Linking.openURL('https://coffeeshop.chat/child-safety')}>Child Safety Policy</Text>.
          </Text>
```

(The screen currently has no `useTheme()` — add `const theme = useTheme();` and the react-native-paper import if missing.)

5. Add styles: `tosLoader: {marginVertical: 24}`, `summaryNotice: {marginBottom: 12, fontStyle: 'italic', opacity: 0.7}`, `footerLinks: {marginTop: 8, marginBottom: 4, opacity: 0.85}`.

Do NOT touch `handleAccept` in this task.

- [ ] **Step 6: Verify + commit**

Run (from `mobile/`): `npm test -- tosApi && npm run lint && npx tsc --noEmit`
Expected: clean per the global bar.

```bash
git add mobile/src/services/tosApi.ts mobile/src/services/tosApi.test.ts mobile/src/screens/onboarding/TermsOfServiceScreen.tsx mobile/package.json mobile/package-lock.json
git commit -m "feat(mobile): Terms screen renders the live canonical ToS (summary fallback offline)"
```

---

### Task 3: `LocationScreen` + move account creation after it (TDD for the payload)

**Files:**
- Create: `mobile/src/screens/onboarding/LocationScreen.tsx`
- Modify: `mobile/src/screens/onboarding/index.ts` (export it)
- Modify: `mobile/src/services/authApi.ts` (add location fields to `AnonymousSignupData` + POST body)
- Modify: `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` (`handleAccept` navigates to `Location` instead of creating)
- Modify: `mobile/src/navigation/AppNavigator.tsx` (register `Location` in the unauthenticated stack, after `Terms`)
- Test: `mobile/src/services/authApi.test.ts` (extend)

**Interfaces:**
- Consumes: `LocationSelector` + `LocationData` from `@components/LocationSelector` (self-contained: runtime permission, GPS, city coords, 'none'); `authApi.createAnonymousUser`; `useUser().setUser`.
- Produces: route `'Location'` taking `{userData: AnonymousSignupData}`; `AnonymousSignupData` gains `latitude?: number; longitude?: number; country?: string; city?: string`.

- [ ] **Step 1: Write the failing test**

Append inside `authApi.test.ts`'s describe:

```ts
  it('includes location fields when provided; omits them when absent', async () => {
    await authApi.createAnonymousUser({
      username: 'located_fox',
      interests: ['Music', 'Art'],
      ageAttested: true,
      latitude: 23.8103,
      longitude: 90.4125,
      country: 'Bangladesh',
      city: 'Dhaka',
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'located_fox',
      ageRange: undefined,
      gender: undefined,
      bio: undefined,
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: undefined,
      latitude: 23.8103,
      longitude: 90.4125,
      country: 'Bangladesh',
      city: 'Dhaka',
    });
  });
```

NOTE: the three existing full-body assertions gain `latitude: undefined, longitude: undefined, country: undefined, city: undefined` — update them in the same edit (established shared-shape style).

- [ ] **Step 2: RED**

Run (from `mobile/`): `npm test -- authApi` → FAIL (body mismatch).

- [ ] **Step 3: Implement threading**

`authApi.ts` — extend the interface:

```ts
  /** Discovery location chosen on the Location step; all absent for "anywhere". */
  latitude?: number;
  longitude?: number;
  country?: string;
  city?: string;
```

and the POST body gains `latitude: data.latitude, longitude: data.longitude, country: data.country, city: data.city,` after `inviteCode`.

`TermsOfServiceScreen.tsx` — `handleAccept`'s pre-auth branch becomes a pure navigation (the creation call, `setSubmitting`, and the whole catch block MOVE OUT in this task — they reappear in LocationScreen):

```ts
  const handleAccept = () => {
    if (!userData) {
      // Authenticated-no-interests path (pre-existing behavior): continue to profile setup.
      navigation.navigate('ProfileSetup' as never);
      return;
    }
    // Pre-auth signup: location is chosen next; account creation happens there
    // (mirrors web's invite → terms → location → create order).
    // @ts-ignore - navigation types
    navigation.navigate('Location', {userData});
  };
```

(Remove the now-unused `submitting` state, `authApi` import, and `useUser` import from Terms IF nothing else in the file uses them — check before deleting.)

Create `mobile/src/screens/onboarding/LocationScreen.tsx`:

```tsx
import React, {useState} from 'react';
import {View, StyleSheet, ScrollView, Alert} from 'react-native';
import {Button, Text, Surface, useTheme} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {authApi, type AnonymousSignupData} from '@services/authApi';
import LocationSelector, {type LocationData} from '@components/LocationSelector';

type LocationRouteParams = {Location: {userData?: AnonymousSignupData}};

/**
 * Final signup step (mirrors web's location step): choose GPS / a city /
 * anywhere, then create the account. LocationSelector owns the runtime
 * permission + GPS plumbing; "anywhere" (type 'none') sends no coordinates.
 */
export function LocationScreen() {
  const theme = useTheme();
  const navigation = useNavigation();
  const route = useRoute<RouteProp<LocationRouteParams, 'Location'>>();
  const {setUser} = useUser();
  const userData = route.params?.userData;

  const [location, setLocation] = useState<LocationData | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async () => {
    if (!userData || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      const loc = location && location.type !== 'none' ? location : undefined;
      const user = await authApi.createAnonymousUser({
        ...userData,
        latitude: loc?.latitude,
        longitude: loc?.longitude,
        country: loc?.country,
        city: loc?.city,
      });
      setUser(user);
      // No manual navigation — AppNavigator re-renders on user state.
    } catch (error: any) {
      const message: string = error?.message || 'Failed to create your account';
      if (message.includes('409') || message.toLowerCase().includes('already taken')) {
        Alert.alert(
          'Username taken',
          'That username was just taken — go back and generate a new one.',
          [{text: 'OK', onPress: () => navigation.navigate('Landing' as never)}],
        );
      } else if (message.includes('403') && message.toLowerCase().includes('invite code')) {
        // Single-use codes can be claimed/revoked between validation and signup.
        Alert.alert(
          'Invite code no longer valid',
          'That invite code has already been used or revoked. Please enter a different code.',
          [{text: 'OK', onPress: () => navigation.navigate('Invite' as never)}],
        );
      } else {
        Alert.alert('Error', message);
      }
      setSubmitting(false);
    }
  };

  if (!userData) {
    // Only reachable from Terms with userData; recover defensively.
    navigation.goBack();
    return null;
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Surface style={styles.surface} elevation={1}>
          <Text variant="headlineMedium" style={styles.title}>
            How close do you want strangers?
          </Text>
          <Text variant="bodyMedium" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            Your location powers nearby discovery. Use GPS, pick a city, or stay
            anywhere on earth — you can change this later in your profile.
          </Text>

          <LocationSelector value={location} onChange={setLocation} />

          <Button
            mode="contained"
            onPress={handleCreate}
            loading={submitting}
            disabled={submitting}
            style={styles.button}
            testID="button-create-account">
            Start brewing
          </Button>
        </Surface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 12, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20},
  button: {marginTop: 20},
});
```

`onboarding/index.ts`: add `export {LocationScreen} from './LocationScreen';`.

`AppNavigator.tsx` — register after `Terms` in the unauthenticated stack, importing from `@screens/onboarding`:

```tsx
            <Stack.Screen
              name="Location"
              component={LocationScreen}
              options={{headerShown: true, title: 'Your Location'}}
            />
```

- [ ] **Step 4: GREEN + static checks**

Run (from `mobile/`): `npm test -- authApi` → PASS (6 tests). Then `npm run lint && npx tsc --noEmit` → clean per bar.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/screens/onboarding/LocationScreen.tsx mobile/src/screens/onboarding/index.ts mobile/src/screens/onboarding/TermsOfServiceScreen.tsx mobile/src/services/authApi.ts mobile/src/services/authApi.test.ts mobile/src/navigation/AppNavigator.tsx
git commit -m "feat(mobile): location step in signup; account creation moves after it (web parity)"
```

---

### Task 4: Emulator walkthrough of the new flow

**Files:**
- Modify: `mobile/README.md` (extend the "Invite gate — on-device verification" checklist to the six-screen flow)
- No source changes expected; fixes discovered here go in this task's commit.

- [ ] **Step 1: Set up**

Flip `USE_PRODUCTION_SERVER = false` in `mobile/src/config/devServer.ts` (Task 1's one-flip). Start the dev server (repo root): `PORT=5001 INVITE_GATE_ENABLED=true npm run dev`. Mint a code: `DATABASE_URL=<dev url from .env> npx tsx scripts/mintInviteCodes.ts --count 1 --label "parity-test"`. Launch: from `mobile/`, `npm run start` (Metro) + `npm run android`.

- [ ] **Step 2: Walk and record (in the report)**

1. Terms shows a loader then the LIVE ToS (spot-check: it contains "Version: Beta-1.1" — the hardcoded summary doesn't).
2. Airplane-mode relaunch to Terms → summary fallback + notice renders; disable airplane mode after.
3. Full flow: Start Brewing → Invite (valid code) → Landing → Terms accept → **Location** appears.
4. Location paths: (a) "Use my location" → permission dialog → grant → create → MainTabs; verify in the dev DB the user row has latitude/longitude. Delete the user (or use fresh codes) between runs — mint extra codes as needed. (b) deny permission → selector still usable → pick a city → create → user has city coords. (c) "anywhere" → create → user has NULL lat/long.
5. 403 recovery: reuse a consumed code through the flow → alert at creation → lands back on Invite.
6. Revert `USE_PRODUCTION_SERVER` to `true`, kill the dev server, `git diff` shows only intended changes.

- [ ] **Step 3: Update the README checklist + commit**

Extend the on-device checklist with the Location-step cases (grant/deny/anywhere) and the live-ToS/fallback checks.

```bash
git add mobile/README.md
git commit -m "docs(mobile): extend on-device checklist to the location step + live ToS"
```

---

### Task 5: Claude Design prompt (document only)

**Files:**
- Create: `docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md`

Follow the house style of `docs/design/2026-07-06-trivia-badges-design-prompt.md` (Context / Scope — exactly N elements, nothing else / per-element constraints / copy freeze). Content requirements:
- **Context:** mobile auth/onboarding currently uses react-native-paper defaults + generic copy; web uses the Café Quotidien system (stamp chips, mono eyebrows, display serif headings, warm café palette). Engineering has shipped the flows; this prompt requests final visuals only.
- **Scope — exactly five screens, mobile only:** Onboarding (welcome / Start Brewing), Invite (code entry + request-an-invitation form), Landing (profile form: handle, about-you, interests, 18+), Terms (live markdown document + accept), Location (GPS / city / anywhere + Start brewing CTA).
- **Per-screen states to design:** Invite: gate-checking loader, code error, request form, request confirmation, rate-limit error; Terms: loading, live-document, summary-fallback-with-notice; Location: permission-denied note, GPS loading, city picker open.
- **Hard constraints (state verbatim):** implementable with react-native-paper components + StyleSheet (no new native deps); ALL user-facing copy is frozen — strings are a contract with the server/web (list the frozen strings: the six invite-screen strings, the Terms footer, "How close do you want strangers?"); dark + light themes; Android-first (min touch target 48dp).
- **Deliverable ask:** screen designs + a reusable token sheet (colors/type/spacing) mapped to react-native-paper theme overrides, so engineering can implement as a `PaperProvider` theme + per-screen styles.

- [ ] Write it, then commit:

```bash
git add docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md
git commit -m "docs(design): Claude Design prompt for mobile auth/onboarding (Café Quotidien)"
```

---

### Task 6: KB docs + roadmap strike-through

**Files:**
- Modify: `docs/00_overview/04_roadmap.md` — in "Mobile/web parity backlog": mark RESOLVED (with this change) the ToS item, the location item, the flow-order item, and the dev-targeting item; the design-drift item stays open but gains "(prompt drafted: docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md; implementation pending the export)".
- Modify: `docs/01_development/05_mobile_app.md` — flow description updated to the six-screen signup; live-ToS behavior noted.
- Modify: `docs/01_development/02_repo_structure.md` — `mobile/src/config/devServer.ts`, `mobile/src/services/tosApi.ts`, `mobile/src/screens/onboarding/LocationScreen.tsx`.
- Modify: `CLAUDE.md` — Mobile section: one line each for `tosApi`/`LocationScreen`/`config/devServer.ts`; note the new `react-native-markdown-display` dep.

- [ ] **Step 1: Make the edits** (surgical, per `docs/10_governance/02_documentation_update_process.md`; every claim must match shipped behavior).

- [ ] **Step 2: Full verification**

From `mobile/`: `npm test && npm run lint && npx tsc --noEmit` (bar: nothing new). From repo root: `npm test` → 512 tests green (no server changes — confirms nothing leaked).

- [ ] **Step 3: Commit**

```bash
git add docs/ CLAUDE.md
git commit -m "docs: mobile web-parity fixes (flow, live ToS, dev targeting, design prompt pointer)"
```
