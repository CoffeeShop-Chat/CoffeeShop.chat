# Choose a Server — Plan 3 of 3: Screens, Share Link, and What Differs Elsewhere

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a person choose the server from the welcome screen or from Settings, by typing an address or opening a `coffeeshop://server/<host>` link, always through a confirmation screen that says who runs the server and what does not work there.

**Architecture:** Two new screens (`ChooseServerScreen`, `ConfirmServerScreen`) sit in the root stack in every sign-in state. Their words and the "what works here" rules are pure functions in `utils/serverCopy.ts`. The switch itself is `useServer().switchServer()` from Plan 2. Push registration moves behind a small service that asks the store whether push can work on the active server; attestation asks the same kind of question for Bean earning; the Terms screen stops sign-up when another server's Terms cannot be read.

**Tech Stack:** React Native 0.82, react-native-paper, React Navigation 7, `@react-native-firebase/*`, Jest + `react-test-renderer`.

**Spec:** `docs/superpowers/specs/2026-12-01-choose-a-server-design.md` §3.4–§3.6, §4, §5, §6, §7
**Requires:** Plan 1 (`…-1-server.md`) and Plan 2 (`…-2-mobile-store.md`) merged.
**Screens:** design canvas "Choose a server — mobile screens", first row (1–5): https://claude.ai/artifact/7WGrk4CqkADvayW1VPLY6k — the canvas could not be opened while this plan was written. The screens below are built from the spec's descriptions with existing components. **Before Task 2, the implementer (or the founder) compares each screen with its artboard and adjusts wording and layout to match; see "Left open" at the end.**

## Global Constraints

- Work in `mobile/`. All paths below are relative to the repo root.
- Labels fixed by the spec, verbatim: `Use a different server`, `Check server`, `Stay on coffeeshop.chat` (rendered as `Stay on <current host>`), `Continue to their Terms`, `Switch server`, `Push notifications are not available on this server`.
- A share link **never** switches server by itself: it fills in the address on Choose a server; checking and the confirmation screen still follow.
- Nothing switches server except the confirmation screen's button, and a tap on a server this device has already used (listed only when Choose a server is opened from Settings).
- Inline field errors stay in the `error` colour; the "server too new" case, and the fixed warning on the confirmation screen, use `WarnCallout`.
- Colours only through `useAppTheme()`; no hex in screens. Reuse `Eyebrow`, `WarnCallout`, `SettingsOption` and react-native-paper components. No new visual language.
- On a server that is not the default: the device's push token is neither fetched nor sent unless that server's `features.pushProjectId` equals the Firebase project this app was built with; no attestation headers are sent unless `features.beanEarning` is true; sign-up stops if the server's `/TOS.md` cannot be loaded. On the default server all three behave exactly as today.
- The 18+ confirmation stays in the app for every server (it is on the Landing step; this plan does not touch it).
- `@shared/*` is **types only** at runtime in mobile. Use `import type` for anything from `@shared/schema`.
- Mobile type errors are load-bearing: `npx tsc --noEmit` must stay at 0 errors.
- Jest baseline after Plan 2: `cd mobile && npx jest` → 37 suites, 290 tests, with `__tests__/App.test.tsx` the only failing suite (pre-existing). After this plan: 46 suites, 358 tests, same single failure.
- Every test file that renders a screen unmounts it in `afterEach` (react-native-paper's `TextInput` and `Button` keep timers; see the Jest gotcha added to `CLAUDE.md` by Plan 2).
- Before any emulator test: check the installed build and the server target —
  `adb shell dumpsys package com.coffeeshopmobile | grep -E "versionName|lastUpdateTime"` and `mobile/src/config/devServer.ts` (`USE_PRODUCTION_SERVER`). Never test against the production server; use local ones.
- The repository is public: examples use `chat.example.org`, `Riverside Café`, `hello@example.org`. No real addresses, and never an admin panel address (write `<ADMIN_PANEL_PATH>`).
- Branch: `feat/choose-a-server-mobile-screens` from `main` (after Plans 1 and 2 are merged). Commit after every task. Do not push or open a PR unless the founder asks.

## File Structure

| File | Responsibility |
|---|---|
| `mobile/src/utils/serverCopy.ts` (create) | pure: every message on the two screens, the fixed warning, `pushAllowed`, `attestationAllowed`, the "what works here" lines |
| `mobile/src/utils/joinPolicy.ts` (modify) | `joinRuleSummary()` — one sentence saying who may join |
| `mobile/src/services/appFirebase.ts` (create) | the Firebase project this build was made with |
| `mobile/src/screens/server/ChooseServerScreen.tsx` (create) | address field → check → Confirm; known servers when opened from Settings |
| `mobile/src/screens/server/ConfirmServerScreen.tsx` (create) | who runs it, how to join, what works; the only button that switches |
| `mobile/src/navigation/AppNavigator.tsx` (modify) | registers both screens; share-link branch; `onReady` |
| `mobile/src/navigation/navigationService.ts` (modify) | `navigateWhenReady`, `flushPendingNavigation` |
| `mobile/src/screens/auth/OnboardingScreen.tsx` (modify) | the server line under the card |
| `mobile/src/screens/main/SettingsScreen.tsx` (modify) | Server section; push row when push is not available |
| `mobile/android/app/src/main/AndroidManifest.xml` (modify) | the `coffeeshop://server` link reaches the app |
| `mobile/src/utils/parseDeepLink.ts` (modify) | recognises the share link |
| `mobile/src/services/pushRegistration.ts` (create) | can push work here; register; unregister before leaving |
| `mobile/src/contexts/NotificationContext.tsx` (modify) | registers nothing where push cannot work |
| `mobile/src/contexts/ServerContext.tsx` (modify) | unregisters push before a switch |
| `mobile/src/services/attestation.ts` (modify) | no attestation where the server does not verify it |
| `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` (modify) | links to the active server; no summary fallback elsewhere |
| `docs/03_hosting/08_run_your_own_server.md` (create) | the self-hosting guide |

---

### Task 1: The words and the rules (pure)

**Files:**
- Create: `mobile/src/utils/serverCopy.ts`, `mobile/src/utils/serverCopy.test.ts`
- Modify: `mobile/src/utils/joinPolicy.ts` (before `welcomeNote`), `mobile/src/utils/joinPolicy.test.ts`

**Interfaces:**
- Consumes: `type AddressProblem` from `@utils/serverAddress` (Plan 2); `type ServerInfo`, `type PublicJoinPolicy` from `@shared/schema`.
- Produces, from `@utils/serverCopy`:
  - `addressProblemMessage(problem: AddressProblem): string`
  - `type CheckProblem = 'not_a_server' | 'unreachable'`, `checkProblemMessage(problem: CheckProblem): string`
  - `TOO_NEW_MESSAGE`, `ALREADY_HERE_MESSAGE`, `PUSH_UNAVAILABLE_MESSAGE`, `TERMS_UNAVAILABLE_MESSAGE` (strings)
  - `otherServerWarning(defaultHost: string): string`
  - `pushAllowed(isDefault: boolean, info: ServerInfo | null, appProjectId: string | null): boolean`
  - `attestationAllowed(isDefault: boolean, info: ServerInfo | null): boolean`
  - `type FeatureLine = {key: string; label: string; works: boolean; note?: string}`, `serverFeatureLines(isDefault, info, appProjectId): FeatureLine[]` (keys, in order: `core`, `password`, `push`, `beans`, `emailLinks`)
- Produces, from `@utils/joinPolicy`: `joinRuleSummary(policy: PublicJoinPolicy): string`.

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull --ff-only origin main && git checkout -b feat/choose-a-server-mobile-screens
```

- [ ] **Step 2: Write the failing tests**

Create `mobile/src/utils/serverCopy.test.ts`:

```ts
import {
  addressProblemMessage,
  checkProblemMessage,
  otherServerWarning,
  pushAllowed,
  attestationAllowed,
  serverFeatureLines,
} from './serverCopy';

const info = (features: {pushProjectId?: string | null; beanEarning?: boolean} = {}) => ({
  software: 'coffeeshop' as const,
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: null, contact: null},
  join: {rule: 'open' as const, venueName: null, radiusMeters: null},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false, ...features},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'},
});

describe('messages', () => {
  it('address problems', () => {
    expect(addressProblemMessage('empty')).toBe('Enter the address of the server.');
    expect(addressProblemMessage('insecure')).toBe('Only secure (https) servers can be used.');
    expect(addressProblemMessage('invalid')).toBe(
      "That doesn't look like a server address. Enter it like chat.example.org.",
    );
  });
  it('check problems', () => {
    expect(checkProblemMessage('not_a_server')).toBe('No CoffeeShop server was found at that address.');
    expect(checkProblemMessage('unreachable')).toBe(
      "Couldn't reach that server. Check the address and your connection, then try again.",
    );
  });
  it('the warning names the server this app ships with', () => {
    expect(otherServerWarning('coffeeshop.chat')).toBe(
      'This server is run by someone else, not by coffeeshop.chat. coffeeshop.chat cannot see or act on ' +
        "anything that happens there: reports, blocks and moderation go to this server's operator.",
    );
  });
});

describe('pushAllowed', () => {
  it('the default server: yes, as before', () => {
    expect(pushAllowed(true, null, null)).toBe(true);
  });
  it("another server: only when it sends through the app's own Firebase project", () => {
    expect(pushAllowed(false, info({pushProjectId: 'app-project'}), 'app-project')).toBe(true);
    expect(pushAllowed(false, info({pushProjectId: 'their-project'}), 'app-project')).toBe(false);
    expect(pushAllowed(false, info({pushProjectId: null}), 'app-project')).toBe(false);
  });
  it('anything unknown means no', () => {
    expect(pushAllowed(false, null, 'app-project')).toBe(false);
    expect(pushAllowed(false, info({pushProjectId: 'app-project'}), null)).toBe(false);
    expect(pushAllowed(false, info({pushProjectId: null}), null)).toBe(false);
  });
});

describe('attestationAllowed', () => {
  it('the default server: yes, as before', () => {
    expect(attestationAllowed(true, null)).toBe(true);
  });
  it('another server: only when it says Bean earning is on', () => {
    expect(attestationAllowed(false, info({beanEarning: true}))).toBe(true);
    expect(attestationAllowed(false, info({beanEarning: false}))).toBe(false);
    expect(attestationAllowed(false, null)).toBe(false);
  });
});

describe('serverFeatureLines', () => {
  const works = (lines: ReturnType<typeof serverFeatureLines>) =>
    Object.fromEntries(lines.map(l => [l.key, l.works]));

  it('the default server: everything works', () => {
    expect(works(serverFeatureLines(true, null, 'app-project'))).toEqual({
      core: true,
      password: true,
      push: true,
      beans: true,
      emailLinks: true,
    });
  });
  it('a typical other server: no push, no Beans, login links in the browser', () => {
    const lines = serverFeatureLines(false, info(), 'app-project');
    expect(works(lines)).toEqual({core: true, password: true, push: false, beans: false, emailLinks: false});
    expect(lines.find(l => l.key === 'emailLinks')?.note).toBe(
      "They open that server's website in your browser instead.",
    );
  });
  it('another server that does support them says so', () => {
    const lines = serverFeatureLines(false, info({pushProjectId: 'app-project', beanEarning: true}), 'app-project');
    expect(works(lines)).toEqual({core: true, password: true, push: true, beans: true, emailLinks: false});
  });
});
```

In `mobile/src/utils/joinPolicy.test.ts`:

Replace:

```ts
  welcomeNote,
  locationProblemMessage,
```

with:

```ts
  welcomeNote,
  joinRuleSummary,
  locationProblemMessage,
```

Replace:

```ts
    expect(joinRefusalAlert(undefined)).toEqual(expected);
  });
});
```

with:

```ts
    expect(joinRefusalAlert(undefined)).toEqual(expected);
  });
});

describe('joinRuleSummary', () => {
  it('says who may join, for each rule', () => {
    expect(joinRuleSummary({rule: 'open', venueName: null, radiusMeters: null})).toBe('Anyone can join.');
    expect(joinRuleSummary({rule: 'code', venueName: null, radiusMeters: null})).toBe('You need an invitation code.');
    expect(joinRuleSummary({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500})).toBe(
      'You need to be at Riverside Café (within 500 m).',
    );
    expect(joinRuleSummary({rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 2500})).toBe(
      'You need to be at Riverside Café (within 2.5 km), or have an invitation code.',
    );
  });
});
```

- [ ] **Step 3: Run to verify they fail**

Run: `cd mobile && npx jest src/utils/serverCopy.test.ts src/utils/joinPolicy.test.ts`
Expected: FAIL — cannot find module `./serverCopy`; `joinRuleSummary` is not a function.

- [ ] **Step 4: Write the module**

Create `mobile/src/utils/serverCopy.ts`:

```ts
// Choosing a server — the words on the screens and the "what works here" rules.
// Pure (no native or network imports), so screens can use it under Jest.
import type {ServerInfo} from '@shared/schema';
import type {AddressProblem} from './serverAddress';

export function addressProblemMessage(problem: AddressProblem): string {
  switch (problem) {
    case 'empty':
      return 'Enter the address of the server.';
    case 'insecure':
      return 'Only secure (https) servers can be used.';
    case 'invalid':
      return "That doesn't look like a server address. Enter it like chat.example.org.";
  }
}

export type CheckProblem = 'not_a_server' | 'unreachable';

export function checkProblemMessage(problem: CheckProblem): string {
  switch (problem) {
    case 'not_a_server':
      return 'No CoffeeShop server was found at that address.';
    case 'unreachable':
      return "Couldn't reach that server. Check the address and your connection, then try again.";
  }
}

export const TOO_NEW_MESSAGE = 'This server needs a newer version of the app. Update the app, then try again.';
export const ALREADY_HERE_MESSAGE = 'You are already on this server.';
export const PUSH_UNAVAILABLE_MESSAGE = 'Push notifications are not available on this server';
export const TERMS_UNAVAILABLE_MESSAGE =
  "Couldn't load this server's Terms. You can't sign up here until they load.";

/** The fixed warning on the confirmation screen. `defaultHost` is the server this app ships with. */
export function otherServerWarning(defaultHost: string): string {
  return (
    `This server is run by someone else, not by ${defaultHost}. ` +
    `${defaultHost} cannot see or act on anything that happens there: ` +
    "reports, blocks and moderation go to this server's operator."
  );
}

/**
 * Push reaches this device only through the Firebase project the app was built
 * with. On the default server that is taken as given (today's behaviour); on any
 * other server the server must say it sends through that same project.
 * Anything unknown means no.
 */
export function pushAllowed(isDefault: boolean, info: ServerInfo | null, appProjectId: string | null): boolean {
  if (isDefault) {
    return true;
  }
  return !!info && !!appProjectId && info.features.pushProjectId === appProjectId;
}

/** Attestation headers (Bean earning) are sent only where the server says it verifies them. */
export function attestationAllowed(isDefault: boolean, info: ServerInfo | null): boolean {
  return isDefault || info?.features.beanEarning === true;
}

export type FeatureLine = {key: string; label: string; works: boolean; note?: string};

/** "What works here and what does not", in the order shown on the confirmation screen. */
export function serverFeatureLines(
  isDefault: boolean,
  info: ServerInfo | null,
  appProjectId: string | null,
): FeatureLine[] {
  return [
    {key: 'core', label: 'Chat, the local feed and trivia duels', works: true},
    {key: 'password', label: 'Logging in with a password', works: true},
    {key: 'push', label: 'Push notifications', works: pushAllowed(isDefault, info, appProjectId)},
    {key: 'beans', label: 'Earning Beans from duels', works: attestationAllowed(isDefault, info)},
    isDefault
      ? {key: 'emailLinks', label: 'Emailed login links open in the app', works: true}
      : {
          key: 'emailLinks',
          label: 'Emailed login links open in the app',
          works: false,
          note: "They open that server's website in your browser instead.",
        },
  ];
}
```

In `mobile/src/utils/joinPolicy.ts` (keep the file free of runtime imports — `tests/unit/joinPolicy.test.ts` in the repo root loads it by hand and fails on any):

Replace:

```ts
  return `You need to be within ${radiusOf(policy)} of ${venueOf(policy)} ${how}. Try again when you are there.`;
}
```

with:

```ts
  return `You need to be within ${radiusOf(policy)} of ${venueOf(policy)} ${how}. Try again when you are there.`;
}

/** One sentence saying who may join; shown before someone switches to a server. */
export function joinRuleSummary(policy: PublicJoinPolicy): string {
  switch (policy.rule) {
    case 'open':
      return 'Anyone can join.';
    case 'code':
      return 'You need an invitation code.';
    case 'nearby':
      return `You need to be at ${venueOf(policy)} (within ${radiusOf(policy)}).`;
    case 'nearby_or_code':
      return `You need to be at ${venueOf(policy)} (within ${radiusOf(policy)}), or have an invitation code.`;
  }
}
```

- [ ] **Step 5: Run tests and type-check**

Run: `cd mobile && npx jest src/utils/serverCopy.test.ts src/utils/joinPolicy.test.ts && npx tsc --noEmit`
Expected: PASS (11 + 17 tests); `tsc` prints nothing.

Run (repo root): `npx vitest run tests/unit/joinPolicy.test.ts`
Expected: 1 file passed.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/utils/serverCopy.ts mobile/src/utils/serverCopy.test.ts mobile/src/utils/joinPolicy.ts mobile/src/utils/joinPolicy.test.ts
git commit -m "feat(mobile): choose-a-server copy and the what-works-here rules"
```

---

### Task 2: Choose a server, Confirm the server

**Files:**
- Create: `mobile/src/services/appFirebase.ts`
- Create: `mobile/src/screens/server/ChooseServerScreen.tsx`, `mobile/src/screens/server/ChooseServerScreen.test.tsx`
- Create: `mobile/src/screens/server/ConfirmServerScreen.tsx`, `mobile/src/screens/server/ConfirmServerScreen.test.tsx`
- Modify: `mobile/src/navigation/AppNavigator.tsx` (imports ~line 38; root stack ~line 330)

**Interfaces:**
- Consumes: `useServer()` (Plan 2); `ALLOW_HTTP`, `DEFAULT_SERVER`, `fetchServerInfo`, `knownServers`, `type KnownServer` (`@services/serverStore`, Plan 2); `normalizeServerAddress`, `serverHost` (Plan 2); everything from Task 1.
- Produces:
  - `appFirebaseProjectId(): string | null` from `@services/appFirebase`
  - routes: `ChooseServer` (params `{address?: string; fromSettings?: boolean} | undefined`) and `ConfirmServer` (params `{url: string; info: ServerInfo}`)
  - testIDs — Choose: `input-server-address`, `text-server-error`, `callout-too-new`, `button-check-server`, `button-stay`. Confirm: `text-server-name`, `text-server-address`, `text-server-operator`, `text-server-contact`, `text-server-join`, `callout-other-server`, `feature-<key>-yes` / `feature-<key>-no`, `button-confirm-server`, `button-back`.

Where "Continue to their Terms" leads: the button switches server, and everything below `ServerProvider` is mounted afresh — the target server's welcome screen, or straight into the app if this device already has a session there (spec §3.4). From that welcome screen the existing sign-up reaches that server's Terms before any account is created. The Terms screen cannot be opened directly from here: it needs the profile details the Landing step collects.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/screens/server/ChooseServerScreen.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockFetchServerInfo = jest.fn();
const mockKnownServers = jest.fn();
const mockSwitchServer = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockParams: {address?: string; fromSettings?: boolean} | undefined;
let mockActive = 'https://coffeeshop.chat';

jest.mock('@services/serverStore', () => ({
  ALLOW_HTTP: false,
  fetchServerInfo: (...a: unknown[]) => mockFetchServerInfo(...a),
  knownServers: (...a: unknown[]) => mockKnownServers(...a),
}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockActive, isDefault: true, switchServer: mockSwitchServer}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: mockParams}),
}));

import {ChooseServerScreen} from './ChooseServerScreen';

const info = {
  software: 'coffeeshop',
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: null, contact: null},
  join: {rule: 'open', venueName: null, radiusMeters: null},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'},
};

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <ChooseServerScreen />
      </PaperProvider>,
    );
  });
  mounted = tree;
  return tree;
};
// Unmount after every test: Paper's TextInput and Button keep timers running, and
// one that fires after Jest has torn the environment down crashes the worker.
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted!.unmount());
    mounted = undefined;
  }
});
const byId = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID);
const has = (tree: renderer.ReactTestRenderer, testID: string) => byId(tree, testID).length > 0;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const type = async (tree: renderer.ReactTestRenderer, value: string) => {
  const input = tree.root.findAll(
    n => n.props.testID === 'input-server-address' && typeof n.props.onChangeText === 'function',
  )[0];
  await act(async () => {
    input.props.onChangeText(value);
  });
};
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};
const addressValue = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll(n => n.props.testID === 'input-server-address' && typeof n.props.onChangeText === 'function')[0]
    .props.value;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = undefined;
  mockActive = 'https://coffeeshop.chat';
  mockKnownServers.mockResolvedValue([{url: 'https://coffeeshop.chat', name: 'coffeeshop.chat'}]);
  mockSwitchServer.mockResolvedValue(undefined);
});

describe('ChooseServerScreen — the address', () => {
  it('starts empty, offers to stay, and lists no servers when opened from the welcome screen', async () => {
    const tree = await mount();
    expect(addressValue(tree)).toBe('');
    expect(text(tree)).toContain('Stay on coffeeshop.chat');
    expect(text(tree)).toContain('https://'); // the fixed prefix
    expect(mockKnownServers).not.toHaveBeenCalled();
  });

  it('"Stay on …" goes back without checking or switching anything', async () => {
    const tree = await mount();
    await press(tree, 'button-stay');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });

  it('a share link fills the address in and does NOT switch or even check by itself', async () => {
    mockParams = {address: 'chat.example.org'};
    const tree = await mount();
    expect(addressValue(tree)).toBe('chat.example.org');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
    expect(mockSwitchServer).not.toHaveBeenCalled();
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });
});

describe('ChooseServerScreen — Check server', () => {
  it('a good server: goes to the confirmation screen with its address and info, without switching', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'ok', info});
    const tree = await mount();
    await type(tree, ' Chat.Example.org/ ');
    await press(tree, 'button-check-server');
    expect(mockFetchServerInfo).toHaveBeenCalledWith('https://chat.example.org');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ConfirmServer', {url: 'https://chat.example.org', info});
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });

  it('an address that makes no sense: inline error, no request', async () => {
    const tree = await mount();
    await type(tree, 'not a server');
    await press(tree, 'button-check-server');
    expect(has(tree, 'text-server-error')).toBe(true);
    expect(text(tree)).toContain('Enter it like chat.example.org');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });

  it('http:// is refused in a release build', async () => {
    const tree = await mount();
    await type(tree, 'http://chat.example.org');
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain('Only secure (https) servers can be used.');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });

  it('the server you are already on: says so, no request', async () => {
    const tree = await mount();
    await type(tree, 'coffeeshop.chat');
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain('You are already on this server.');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });

  it('not a CoffeeShop server, and unreachable, each get their own inline error', async () => {
    const tree = await mount();
    await type(tree, 'chat.example.org');
    mockFetchServerInfo.mockResolvedValue({outcome: 'not_a_server'});
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain('No CoffeeShop server was found at that address.');
    mockFetchServerInfo.mockResolvedValue({outcome: 'unreachable'});
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain("Couldn't reach that server.");
    expect(has(tree, 'callout-too-new')).toBe(false);
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('a server that is too new uses the warn callout, not the inline error', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'too_new'});
    const tree = await mount();
    await type(tree, 'chat.example.org');
    await press(tree, 'button-check-server');
    expect(has(tree, 'callout-too-new')).toBe(true);
    expect(has(tree, 'text-server-error')).toBe(false);
    expect(text(tree)).toContain('This server needs a newer version of the app.');
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('typing again clears the previous problem', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'too_new'});
    const tree = await mount();
    await type(tree, 'chat.example.org');
    await press(tree, 'button-check-server');
    await type(tree, 'chat.example.or');
    expect(has(tree, 'callout-too-new')).toBe(false);
  });
});

describe('ChooseServerScreen — opened from Settings', () => {
  beforeEach(() => {
    mockParams = {fromSettings: true};
    mockActive = 'https://chat.example.org';
    mockKnownServers.mockResolvedValue([
      {url: 'https://coffeeshop.chat', name: 'coffeeshop.chat'},
      {url: 'https://chat.example.org', name: 'Riverside Café'},
      {url: 'https://third.example.org', name: 'Third Place'},
    ]);
  });

  it('lists the servers this device has used, except the one it is on', async () => {
    const tree = await mount();
    expect(text(tree)).toContain('Third Place');
    expect(text(tree)).toContain('third.example.org');
    expect(text(tree)).not.toContain('Riverside Café');
    expect(text(tree)).toContain('Stay on chat.example.org');
  });

  it('one tap switches back to a server already used', async () => {
    const tree = await mount();
    const row = tree.root.findAll(n => n.props.title === 'coffeeshop.chat' && typeof n.props.onPress === 'function')[0];
    await act(async () => {
      await row.props.onPress();
    });
    expect(mockSwitchServer).toHaveBeenCalledWith('https://coffeeshop.chat');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });
});
```

Create `mobile/src/screens/server/ConfirmServerScreen.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockSwitchServer = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockParams: {url: string; info: object};
let mockAppProject: string | null = 'app-project';

jest.mock('@services/serverStore', () => ({DEFAULT_SERVER: 'https://coffeeshop.chat'}));
jest.mock('@services/appFirebase', () => ({appFirebaseProjectId: () => mockAppProject}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: 'https://coffeeshop.chat', isDefault: true, switchServer: mockSwitchServer}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: mockParams}),
}));

import {ConfirmServerScreen} from './ConfirmServerScreen';

const info = (over: Record<string, unknown> = {}) => ({
  software: 'coffeeshop',
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: 'Riverside Café Ltd', contact: 'hello@example.org'},
  join: {rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'},
  ...over,
});

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <ConfirmServerScreen />
      </PaperProvider>,
    );
  });
  mounted = tree;
  return tree;
};
// Unmount after every test: Paper's TextInput and Button keep timers running, and
// one that fires after Jest has torn the environment down crashes the worker.
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted!.unmount());
    mounted = undefined;
  }
});
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID).length > 0;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAppProject = 'app-project';
  mockParams = {url: 'https://chat.example.org', info: info()};
  mockSwitchServer.mockResolvedValue(undefined);
});

describe('ConfirmServerScreen — a server run by someone else', () => {
  it('shows the name, address, operator, contact and joining rule', async () => {
    const tree = await mount();
    const shown = text(tree);
    expect(shown).toContain('Riverside Café');
    expect(shown).toContain('chat.example.org');
    expect(shown).toContain('Riverside Café Ltd');
    expect(shown).toContain('hello@example.org');
    expect(shown).toContain('You need to be at Riverside Café (within 500 m), or have an invitation code.');
  });

  it('says "Not stated" when the operator gave no name or contact', async () => {
    mockParams = {url: 'https://chat.example.org', info: info({operator: {name: null, contact: null}})};
    const tree = await mount();
    expect(text(tree).match(/Not stated/g)).toHaveLength(2);
  });

  it('always carries the warning that it is run by someone else', async () => {
    const tree = await mount();
    expect(has(tree, 'callout-other-server')).toBe(true);
    expect(text(tree)).toContain('This server is run by someone else, not by coffeeshop.chat.');
    expect(text(tree)).toContain('cannot see or act on anything that happens there');
  });

  it('says plainly what does not work there', async () => {
    const tree = await mount();
    expect(has(tree, 'feature-core-yes')).toBe(true);
    expect(has(tree, 'feature-password-yes')).toBe(true);
    expect(has(tree, 'feature-push-no')).toBe(true);
    expect(has(tree, 'feature-beans-no')).toBe(true);
    expect(has(tree, 'feature-emailLinks-no')).toBe(true);
  });

  it("shows push and Beans as working only when that server supports this app's", async () => {
    mockParams = {
      url: 'https://chat.example.org',
      info: info({features: {pushProjectId: 'app-project', beanEarning: true, voiceNotes: false}}),
    };
    const tree = await mount();
    expect(has(tree, 'feature-push-yes')).toBe(true);
    expect(has(tree, 'feature-beans-yes')).toBe(true);
  });

  it('"Continue to their Terms" switches to that server, handing over what was just checked', async () => {
    const tree = await mount();
    expect(text(tree)).toContain('Continue to their Terms');
    expect(mockSwitchServer).not.toHaveBeenCalled(); // showing the screen switches nothing
    await press(tree, 'button-confirm-server');
    expect(mockSwitchServer).toHaveBeenCalledTimes(1);
    expect(mockSwitchServer).toHaveBeenCalledWith('https://chat.example.org', mockParams.info);
  });

  it('"Back" returns without switching', async () => {
    const tree = await mount();
    await press(tree, 'button-back');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });
});

describe('ConfirmServerScreen — going back to the default server', () => {
  it('has no warning, and everything works', async () => {
    mockParams = {url: 'https://coffeeshop.chat', info: info({name: 'CoffeeShop.chat'})};
    const tree = await mount();
    expect(has(tree, 'callout-other-server')).toBe(false);
    expect(has(tree, 'feature-push-yes')).toBe(true);
    expect(has(tree, 'feature-beans-yes')).toBe(true);
    expect(has(tree, 'feature-emailLinks-yes')).toBe(true);
    expect(text(tree)).toContain('Use this server');
    expect(text(tree)).not.toContain('Continue to their Terms');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/screens/server`
Expected: FAIL — cannot find module `./ChooseServerScreen` / `./ConfirmServerScreen`.

- [ ] **Step 3: The Firebase project this build was made with**

Create `mobile/src/services/appFirebase.ts`:

```ts
import firebase from '@react-native-firebase/app';

/**
 * The Firebase project this build was made with, or null when Firebase is not
 * really configured. Debug builds ship a placeholder google-services.json
 * ("current_key": "YOUR_API_KEY"), which counts as not configured. Never throws.
 */
export function appFirebaseProjectId(): string | null {
  try {
    const {apiKey, projectId} = firebase.app().options;
    if (!apiKey || apiKey.startsWith('YOUR_') || !projectId) {
      return null;
    }
    return projectId;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Write Choose a server**

Create `mobile/src/screens/server/ChooseServerScreen.tsx`:

```tsx
import React, {useEffect, useState} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView} from 'react-native';
import {Text, TextInput, Button, Surface, Divider} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import {SettingsOption} from '@components/SettingsOption';
import {useServer} from '@contexts/ServerContext';
import {ALLOW_HTTP, fetchServerInfo, knownServers, type KnownServer} from '@services/serverStore';
import {normalizeServerAddress, serverHost} from '@utils/serverAddress';
import {
  addressProblemMessage,
  checkProblemMessage,
  ALREADY_HERE_MESSAGE,
  TOO_NEW_MESSAGE,
} from '@utils/serverCopy';

type ChooseServerParams = {ChooseServer: {address?: string; fromSettings?: boolean} | undefined};

/**
 * Choose a server: type an address (or arrive with one from a share link), have
 * it checked, and go on to the confirmation screen. Nothing here switches
 * server except a tap on a server this device has already used — those are
 * listed only when the screen is opened from Settings.
 */
export function ChooseServerScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<ChooseServerParams, 'ChooseServer'>>();
  const theme = useAppTheme();
  const {server, switchServer} = useServer();
  const linkedAddress = route.params?.address;
  const fromSettings = route.params?.fromSettings === true;

  const [address, setAddress] = useState(linkedAddress ?? '');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [tooNew, setTooNew] = useState(false);
  const [known, setKnown] = useState<KnownServer[]>([]);
  const [switching, setSwitching] = useState(false);

  // A share link opened while this screen is already showing replaces what was typed.
  useEffect(() => {
    if (linkedAddress) {
      setAddress(linkedAddress);
      setError('');
      setTooNew(false);
    }
  }, [linkedAddress]);

  useEffect(() => {
    if (!fromSettings) {
      return;
    }
    let cancelled = false;
    knownServers().then(list => {
      if (!cancelled) {
        setKnown(list.filter(s => s.url !== server));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fromSettings, server]);

  const check = async () => {
    if (checking || switching) {
      return;
    }
    setError('');
    setTooNew(false);
    const normalized = normalizeServerAddress(address, {allowHttp: ALLOW_HTTP});
    if (!normalized.ok) {
      setError(addressProblemMessage(normalized.problem));
      return;
    }
    if (normalized.url === server) {
      setError(ALREADY_HERE_MESSAGE);
      return;
    }
    setChecking(true);
    try {
      const result = await fetchServerInfo(normalized.url);
      if (result.outcome === 'ok') {
        // Switching happens on the next screen, after the person has seen who runs the server.
        // @ts-ignore - navigation types
        navigation.navigate('ConfirmServer', {url: normalized.url, info: result.info});
      } else if (result.outcome === 'too_new') {
        setTooNew(true);
      } else {
        setError(checkProblemMessage(result.outcome));
      }
    } finally {
      setChecking(false);
    }
  };

  // A server this device has used before was confirmed then: one tap switches back.
  const switchToKnown = async (target: KnownServer) => {
    if (checking || switching) {
      return;
    }
    setSwitching(true);
    try {
      await switchServer(target.url);
    } catch {
      setSwitching(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Surface style={[styles.surface, {backgroundColor: theme.colors.surface}]} elevation={1}>
          <Eyebrow>server</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            Choose a server
          </Text>
          <Text variant="bodyMedium" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            CoffeeShop can run on servers set up by other people. Enter the address of the one you
            want to use.
          </Text>

          {known.length > 0 && (
            <View style={styles.knownBox}>
              <Eyebrow style={styles.fieldLabel}>servers you have used</Eyebrow>
              <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
                {known.map((item, index) => (
                  <React.Fragment key={item.url}>
                    {index > 0 && <Divider style={{backgroundColor: theme.colors.outline}} />}
                    <SettingsOption
                      icon="server"
                      title={item.name}
                      subtitle={serverHost(item.url)}
                      onPress={() => switchToKnown(item)}
                      disabled={switching}
                    />
                  </React.Fragment>
                ))}
              </Surface>
            </View>
          )}

          <Eyebrow style={styles.fieldLabel}>address</Eyebrow>
          <TextInput
            mode="flat"
            value={address}
            onChangeText={value => {
              setAddress(value);
              setError('');
              setTooNew(false);
            }}
            placeholder="chat.example.org"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            left={<TextInput.Affix text="https://" />}
            onSubmitEditing={check}
            style={styles.addressInput}
            underlineColor={theme.colors.outline}
            activeUnderlineColor={theme.colors.primary}
            testID="input-server-address"
          />
          {!!error && (
            <Text style={[styles.inlineError, {color: theme.colors.error}]} testID="text-server-error">
              ✕ {error}
            </Text>
          )}
          {tooNew && (
            <View style={styles.callout}>
              <WarnCallout icon="update" testID="callout-too-new">
                {TOO_NEW_MESSAGE}
              </WarnCallout>
            </View>
          )}
          <Button
            mode="contained"
            onPress={check}
            disabled={!address.trim() || checking || switching}
            loading={checking}
            style={styles.ctaButton}
            contentStyle={styles.ctaContent}
            testID="button-check-server">
            Check server
          </Button>
          <Button
            mode="text"
            textColor={theme.colors.cremaText}
            onPress={() => navigation.goBack()}
            style={styles.stayButton}
            testID="button-stay">
            {`Stay on ${serverHost(server)}`}
          </Button>
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20},
  knownBox: {marginBottom: 20},
  group: {borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  fieldLabel: {marginBottom: 6},
  addressInput: {backgroundColor: 'transparent'},
  inlineError: {marginTop: 6, marginBottom: 4},
  callout: {marginTop: 12},
  ctaButton: {marginTop: 12, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
  stayButton: {marginTop: 8},
});

export default ChooseServerScreen;
```

The `https://` prefix is a fixed `TextInput.Affix`. It is what a plain host is given; an address typed with its own scheme keeps it (that is how a dev build reaches `http://10.0.2.2:5001`).

- [ ] **Step 5: Write Confirm the server**

Create `mobile/src/screens/server/ConfirmServerScreen.tsx`:

```tsx
import React, {useState} from 'react';
import {View, StyleSheet, ScrollView} from 'react-native';
import {Text, Button, Surface, Icon} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {ServerInfo} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import {useServer} from '@contexts/ServerContext';
import {DEFAULT_SERVER} from '@services/serverStore';
import {appFirebaseProjectId} from '@services/appFirebase';
import {serverHost} from '@utils/serverAddress';
import {joinRuleSummary} from '@utils/joinPolicy';
import {otherServerWarning, serverFeatureLines} from '@utils/serverCopy';

type ConfirmServerParams = {ConfirmServer: {url: string; info: ServerInfo}};

const NOT_STATED = 'Not stated';

/**
 * Confirm the server: who runs it, how to join, and what does and does not work
 * there. This screen is the person's informed choice — the app switches server
 * only from its button (or from a server already confirmed once).
 */
export function ConfirmServerScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<ConfirmServerParams, 'ConfirmServer'>>();
  const theme = useAppTheme();
  const {switchServer} = useServer();
  const {url, info} = route.params;
  const isDefault = url === DEFAULT_SERVER;
  const [switching, setSwitching] = useState(false);
  const lines = serverFeatureLines(isDefault, info, appFirebaseProjectId());

  const confirm = async () => {
    if (switching) {
      return;
    }
    setSwitching(true);
    try {
      // On success everything below ServerProvider is mounted afresh for the new
      // server, this screen included: there is nothing to navigate to from here.
      await switchServer(url, info);
    } catch {
      setSwitching(false);
    }
  };

  const detail = (label: string, value: string, testID: string) => (
    <View style={styles.detail}>
      <Eyebrow>{label}</Eyebrow>
      <Text variant="bodyLarge" style={{color: theme.colors.onSurface}} testID={testID}>
        {value}
      </Text>
    </View>
  );

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Surface style={[styles.surface, {backgroundColor: theme.colors.surface}]} elevation={1}>
          <Eyebrow>confirm</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            Confirm the server
          </Text>

          {detail('name', info.name, 'text-server-name')}
          {detail('address', serverHost(url), 'text-server-address')}
          {detail('run by', info.operator.name ?? NOT_STATED, 'text-server-operator')}
          {detail('contact', info.operator.contact ?? NOT_STATED, 'text-server-contact')}
          {detail('who can join', joinRuleSummary(info.join), 'text-server-join')}

          {!isDefault && (
            <View style={styles.callout}>
              <WarnCallout icon="alert" testID="callout-other-server">
                {otherServerWarning(serverHost(DEFAULT_SERVER))}
              </WarnCallout>
            </View>
          )}

          <Eyebrow style={styles.sectionLabel}>what works here</Eyebrow>
          {lines.map(line => (
            <View
              key={line.key}
              style={styles.feature}
              accessible
              accessibilityLabel={`${line.label}: ${line.works ? 'works' : 'does not work'} on this server`}
              testID={`feature-${line.key}-${line.works ? 'yes' : 'no'}`}>
              <Icon
                source={line.works ? 'check' : 'close'}
                size={18}
                color={line.works ? theme.colors.success : theme.colors.onSurfaceVariant}
              />
              <View style={styles.featureText}>
                <Text variant="bodyMedium" style={{color: theme.colors.onSurface}}>
                  {line.label}
                </Text>
                {!!line.note && (
                  <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
                    {line.note}
                  </Text>
                )}
              </View>
            </View>
          ))}

          <Button
            mode="contained"
            onPress={confirm}
            disabled={switching}
            loading={switching}
            style={styles.ctaButton}
            contentStyle={styles.ctaContent}
            testID="button-confirm-server">
            {isDefault ? 'Use this server' : 'Continue to their Terms'}
          </Button>
          <Button
            mode="text"
            textColor={theme.colors.cremaText}
            onPress={() => navigation.goBack()}
            disabled={switching}
            style={styles.backButton}
            testID="button-back">
            Back
          </Button>
        </Surface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 16},
  detail: {marginBottom: 12, gap: 2},
  callout: {marginTop: 4, marginBottom: 16},
  sectionLabel: {marginTop: 4, marginBottom: 8},
  feature: {flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 8},
  featureText: {flex: 1, gap: 2},
  ctaButton: {marginTop: 12, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
  backButton: {marginTop: 8},
});

export default ConfirmServerScreen;
```

The contact is shown as plain text on purpose: it comes from a server the app knows nothing about, so it is not made into a tappable link.

- [ ] **Step 6: Register both screens**

In `mobile/src/navigation/AppNavigator.tsx`:

Replace:

```tsx
// Onboarding screens
import {TermsOfServiceScreen, ProfileSetupScreen, LocationScreen} from '@screens/onboarding';

// Main screens
```

with:

```tsx
// Onboarding screens
import {TermsOfServiceScreen, ProfileSetupScreen, LocationScreen} from '@screens/onboarding';

// Server choice (reachable signed out, from the welcome screen, and signed in, from Settings)
import {ChooseServerScreen} from '@screens/server/ChooseServerScreen';
import {ConfirmServerScreen} from '@screens/server/ConfirmServerScreen';

// Main screens
```

Replace:

```tsx
        )}
      </Stack.Navigator>
```

with:

```tsx
        )}
        {/* Present in every state, and listed last so they are never the first screen. */}
        <Stack.Screen
          name="ChooseServer"
          component={ChooseServerScreen}
          options={{headerShown: true, title: 'Choose a server'}}
        />
        <Stack.Screen
          name="ConfirmServer"
          component={ConfirmServerScreen}
          options={{headerShown: true, title: 'Confirm the server'}}
        />
      </Stack.Navigator>
```

They sit outside the signed-in / signed-out branches so that the welcome screen and Settings (nested inside the tabs; `navigate` bubbles up to this stack) can both reach them.

- [ ] **Step 7: Run tests, type-check, lint**

Run: `cd mobile && npx jest src/screens/server && npx tsc --noEmit && npm run lint`
Expected: PASS (Choose 12, Confirm 8); `tsc` prints nothing; lint exits 0 (warnings allowed).

Run: `grep -nE "#[0-9A-Fa-f]{3,8}\b" mobile/src/screens/server/*.tsx`
Expected: no output (no hex colours).

- [ ] **Step 8: Commit**

```bash
git add mobile/src/services/appFirebase.ts mobile/src/screens/server mobile/src/navigation/AppNavigator.tsx
git commit -m "feat(mobile): Choose a server and Confirm the server screens"
```

---

### Task 3: The way in — welcome screen and Settings

**Files:**
- Modify: `mobile/src/screens/auth/OnboardingScreen.tsx`, `mobile/src/screens/auth/OnboardingScreen.test.tsx`
- Modify: `mobile/src/screens/main/SettingsScreen.tsx`
- Create: `mobile/src/screens/main/SettingsScreen.test.tsx`

**Interfaces:**
- Consumes: `useServer()` (Plan 2); `serverHost` (Plan 2); route `ChooseServer` (Task 2).
- Produces: testIDs `text-current-server`, `button-change-server` on the welcome screen; a "SERVER" section in Settings with rows titled `Server` and `Switch server`.

- [ ] **Step 1: Write the failing tests**

In `mobile/src/screens/auth/OnboardingScreen.test.tsx`:

Replace:

```tsx
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn()}),
}));
```

with:

```tsx
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}));

let mockServer = 'https://coffeeshop.chat';
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: true, switchServer: jest.fn()}),
}));
```

Replace:

```tsx
  });
});
```

with:

```tsx
  });
});

describe('OnboardingScreen — the server line', () => {
  beforeEach(() => {
    mockPolicyCached.mockReset();
    mockNavigate.mockReset();
    mockServer = 'https://coffeeshop.chat';
  });

  it('names the server the app is on', async () => {
    const tree = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(tree)).toContain('Server: coffeeshop.chat');
    mockServer = 'https://chat.example.org:8443';
    const other = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(other)).toContain('Server: chat.example.org:8443');
  });

  it('"Use a different server" opens Choose a server', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    const button = tree.root.findAll(
      n => n.props.testID === 'button-change-server' && typeof n.props.onPress === 'function',
    )[0];
    await act(async () => {
      button.props.onPress();
    });
    expect(mockNavigate).toHaveBeenCalledWith('ChooseServer');
  });
});
```

Create `mobile/src/screens/main/SettingsScreen.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockNavigation = {navigate: jest.fn(), goBack: jest.fn(), setParams: jest.fn()};
let mockServer = 'https://coffeeshop.chat';
let mockNotifications: Record<string, unknown>;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: undefined}),
}));
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'u1', username: 'tester', interests: []}, setUser: jest.fn(), logout: jest.fn()}),
}));
jest.mock('@contexts/NotificationContext', () => ({
  useNotifications: () => mockNotifications,
}));
jest.mock('@contexts/ThemeContext', () => ({
  useThemeContext: () => ({themeMode: 'system', setThemeMode: jest.fn()}),
}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: true, switchServer: jest.fn()}),
}));
jest.mock('@tanstack/react-query', () => ({
  useQuery: () => ({data: undefined}),
  useQueryClient: () => ({invalidateQueries: jest.fn()}),
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {get: jest.fn(), post: jest.fn(), delete: jest.fn(), clearSession: jest.fn()},
}));

import {SettingsScreen} from './SettingsScreen';
import {SettingsOption} from '@components/SettingsOption';

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <SettingsScreen />
      </PaperProvider>,
    );
  });
  mounted = tree;
  return tree;
};
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted!.unmount());
    mounted = undefined;
  }
});
const option = (tree: renderer.ReactTestRenderer, title: string) =>
  tree.root.findAllByType(SettingsOption).find(n => n.props.title === title)!;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

beforeEach(() => {
  jest.clearAllMocks();
  mockServer = 'https://coffeeshop.chat';
  mockNotifications = {hasPermission: false, requestPermission: jest.fn(), fcmToken: null, pushAvailable: true};
});

describe('SettingsScreen — Server section', () => {
  it('shows the server the app is on', async () => {
    mockServer = 'https://chat.example.org';
    const tree = await mount();
    expect(text(tree)).toContain('SERVER');
    expect(option(tree, 'Server').props.value).toBe('chat.example.org');
  });

  it('"Switch server" opens Choose a server with the servers already used', async () => {
    const tree = await mount();
    await act(async () => {
      option(tree, 'Switch server').props.onPress();
    });
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ChooseServer', {fromSettings: true});
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/screens/auth/OnboardingScreen.test.tsx src/screens/main/SettingsScreen.test.tsx`
Expected: FAIL — the welcome screen has no server line; Settings has no `Server` row.

- [ ] **Step 3: The server line under the welcome card**

In `mobile/src/screens/auth/OnboardingScreen.tsx`:

Replace:

```tsx
import {welcomeNote} from '@utils/joinPolicy';
import {Eyebrow} from '@components/ui/Eyebrow';

export function OnboardingScreen() {
```

with:

```tsx
import {welcomeNote} from '@utils/joinPolicy';
import {Eyebrow} from '@components/ui/Eyebrow';
import {useServer} from '@contexts/ServerContext';
import {serverHost} from '@utils/serverAddress';

export function OnboardingScreen() {
```

Replace:

```tsx
  const navigation = useNavigation();
  const [error, _setError] = useState<string | null>(null);
```

with:

```tsx
  const navigation = useNavigation();
  const {server} = useServer();
  const [error, _setError] = useState<string | null>(null);
```

Replace:

```tsx
      </Surface>
    </ScrollView>
```

with:

```tsx
      </Surface>

      {/* One line under the card: which server this is, and the way to another one. */}
      <View style={styles.serverLine}>
        <Text
          variant="bodySmall"
          style={{color: theme.colors.onSurfaceVariant}}
          testID="text-current-server">
          {`Server: ${serverHost(server)}`}
        </Text>
        <Button
          mode="text"
          compact
          textColor={theme.colors.cremaText}
          onPress={() => navigation.navigate('ChooseServer' as never)}
          testID="button-change-server">
          Use a different server
        </Button>
      </View>
    </ScrollView>
```

Replace:

```tsx
  },
});
```

with:

```tsx
  },
  serverLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
});
```

- [ ] **Step 4: The Server section in Settings**

In `mobile/src/screens/main/SettingsScreen.tsx`:

Replace:

```tsx
import {useThemeContext} from '@contexts/ThemeContext';
import {SettingsOption} from '@components/SettingsOption';
```

with:

```tsx
import {useThemeContext} from '@contexts/ThemeContext';
import {useServer} from '@contexts/ServerContext';
import {serverHost} from '@utils/serverAddress';
import {SettingsOption} from '@components/SettingsOption';
```

Replace:

```tsx
  const {themeMode, setThemeMode} = useThemeContext();
  const queryClient = useQueryClient();
```

with:

```tsx
  const {themeMode, setThemeMode} = useThemeContext();
  const {server} = useServer();
  const queryClient = useQueryClient();
```

Replace:

```tsx
        </Surface>

        {/* About Section */}
        <View style={styles.sectionHeader}>
```

with:

```tsx
        </Surface>

        {/* Server Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            SERVER
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          <SettingsOption
            icon="server"
            title="Server"
            value={serverHost(server)}
            showChevron={false}
          />
          {rule}

          <SettingsOption
            icon="swap-horizontal"
            title="Switch server"
            subtitle="Your sign-in here stays on this device"
            onPress={() => {
              // @ts-ignore - navigation types
              navigation.navigate('ChooseServer', {fromSettings: true});
            }}
          />
        </Surface>

        {/* About Section */}
        <View style={styles.sectionHeader}>
```

- [ ] **Step 5: Run tests and type-check**

Run: `cd mobile && npx jest src/screens/auth/OnboardingScreen.test.tsx src/screens/main/SettingsScreen.test.tsx && npx tsc --noEmit`
Expected: PASS (5 + 2 tests); `tsc` prints nothing.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/screens/auth/OnboardingScreen.tsx mobile/src/screens/auth/OnboardingScreen.test.tsx mobile/src/screens/main/SettingsScreen.tsx mobile/src/screens/main/SettingsScreen.test.tsx
git commit -m "feat(mobile): server line on the welcome screen; Server section in Settings"
```

---

### Task 4: The share link — `coffeeshop://server/<host>`

**Files:**
- Modify: `mobile/android/app/src/main/AndroidManifest.xml` (first custom-scheme intent filter, ~line 39)
- Modify: `mobile/src/utils/parseDeepLink.ts`, `mobile/src/utils/parseDeepLink.test.ts`
- Modify: `mobile/src/navigation/navigationService.ts`
- Create: `mobile/src/navigation/navigationService.test.ts`, `mobile/src/utils/serverShareLink.test.ts`
- Modify: `mobile/src/navigation/AppNavigator.tsx` (`DeepLinkHandler`; `NavigationContainer`)

**Interfaces:**
- Consumes: route `ChooseServer` with `{address}` (Task 2).
- Produces: `DeepLinkData.type` gains `'server'`, with `DeepLinkData.address?: string`; `navigateWhenReady(name: string, params?: any): void` and `flushPendingNavigation(): void` from `@navigation/navigationService`.

The spec says the `coffeeshop://` scheme is already registered. That is true on iOS (`Info.plist` registers the scheme for any host). On Android the manifest lists the hosts it accepts one by one (`verify`, `magic-link`, `chat`, `post`, `profile`), so `server` has to be added.

- [ ] **Step 1: Write the failing tests**

In `mobile/src/utils/parseDeepLink.test.ts`:

Replace:

```ts
  });
});
```

with:

```ts
  });

  describe('share links to a server', () => {
    it('carry the address as written, to be checked by the Choose a server screen', () => {
      expect(parseDeepLink('coffeeshop://server/chat.example.org')).toEqual({
        type: 'server',
        token: null,
        address: 'chat.example.org',
      });
      expect(parseDeepLink('coffeeshop://server/chat.example.org:8443/')).toEqual({
        type: 'server',
        token: null,
        address: 'chat.example.org:8443',
      });
      expect(parseDeepLink('coffeeshop://server/http://10.0.2.2:5001')).toEqual({
        type: 'server',
        token: null,
        address: 'http://10.0.2.2:5001',
      });
    });
    it('mean the same whichever server is active', () => {
      expect(parseDeepLink('coffeeshop://server/chat.example.org', 'https://third.example.org')).toEqual({
        type: 'server',
        token: null,
        address: 'chat.example.org',
      });
    });
    it('are ignored when they name no server', () => {
      expect(parseDeepLink('coffeeshop://server/')).toEqual({type: null, token: null});
      expect(parseDeepLink('coffeeshop://server')).toEqual({type: null, token: null});
    });
  });
});
```

Create `mobile/src/navigation/navigationService.test.ts`:

```ts
// navigationService creates its ref when it is imported, so the fake ref has to
// be made inside the factory (a `const` up here would not exist yet).
jest.mock('@react-navigation/native', () => {
  const ref = {isReady: jest.fn(), navigate: jest.fn(), reset: jest.fn()};
  return {createNavigationContainerRef: () => ref};
});

import {navigationRef, navigateWhenReady, flushPendingNavigation} from './navigationService';

const ref = navigationRef as unknown as {isReady: jest.Mock; navigate: jest.Mock};

beforeEach(() => {
  // Empty anything left waiting by the previous test, then start clean.
  ref.isReady.mockReset().mockReturnValue(true);
  flushPendingNavigation();
  ref.navigate.mockReset();
});

describe('navigateWhenReady', () => {
  it('navigates at once when the navigator is ready', () => {
    navigateWhenReady('ChooseServer', {address: 'chat.example.org'});
    expect(ref.navigate).toHaveBeenCalledWith('ChooseServer', {address: 'chat.example.org'});
  });

  it('keeps a request made too early and carries it out when the navigator is ready', () => {
    ref.isReady.mockReturnValue(false);
    navigateWhenReady('ChooseServer', {address: 'chat.example.org'});
    flushPendingNavigation(); // still not ready
    expect(ref.navigate).not.toHaveBeenCalled();

    ref.isReady.mockReturnValue(true);
    flushPendingNavigation();
    expect(ref.navigate).toHaveBeenCalledTimes(1);
    expect(ref.navigate).toHaveBeenCalledWith('ChooseServer', {address: 'chat.example.org'});

    flushPendingNavigation(); // nothing left
    expect(ref.navigate).toHaveBeenCalledTimes(1);
  });

  it('only the most recent early request is kept', () => {
    ref.isReady.mockReturnValue(false);
    navigateWhenReady('ChooseServer', {address: 'first.example.org'});
    navigateWhenReady('ChooseServer', {address: 'second.example.org'});
    ref.isReady.mockReturnValue(true);
    flushPendingNavigation();
    expect(ref.navigate.mock.calls).toEqual([['ChooseServer', {address: 'second.example.org'}]]);
  });
});
```

Create `mobile/src/utils/serverShareLink.test.ts`:

```ts
import {parseDeepLink} from './parseDeepLink';
import {normalizeServerAddress} from './serverAddress';

// The share link is `coffeeshop://server/<host>`. Three things have to agree for
// it to work: both platforms must hand the link to the app, the parser must
// recognise it, and what it carries must be an address the app accepts.
describe('share link: coffeeshop://server/<host>', () => {
  const fs = require('fs');
  const path = require('path');
  const mobileRoot = path.join(path.dirname(expect.getState().testPath as string), '..', '..');

  it('Android hands coffeeshop://server links to the app', () => {
    const manifest: string = fs.readFileSync(
      path.join(mobileRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('<data android:scheme="coffeeshop" android:host="server" />');
  });

  it('iOS registers the coffeeshop scheme (any host)', () => {
    const plist: string = fs.readFileSync(
      path.join(mobileRoot, 'ios', 'CoffeeShopMobile', 'Info.plist'),
      'utf8',
    );
    expect(plist).toMatch(/<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>coffeeshop<\/string>/);
  });

  it('what the parser hands over is what the address field accepts', () => {
    const data = parseDeepLink('coffeeshop://server/Chat.Example.org:8443');
    expect(data.type).toBe('server');
    expect(normalizeServerAddress(data.address!)).toEqual({ok: true, url: 'https://chat.example.org:8443'});
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/utils/parseDeepLink.test.ts src/navigation/navigationService.test.ts src/utils/serverShareLink.test.ts`
Expected: FAIL — the share link parses to `{type: null}`; `navigateWhenReady` is not a function; the Android manifest has no `server` host.

- [ ] **Step 3: Android hands the link to the app**

In `mobile/android/app/src/main/AndroidManifest.xml`:

Replace:

```xml
            <data android:scheme="coffeeshop" android:host="magic-link" />
        </intent-filter>
```

with:

```xml
            <data android:scheme="coffeeshop" android:host="magic-link" />
            <!-- Share link to a server: coffeeshop://server/<host>. Opens "Choose a
                 server" with the address filled in; it never switches by itself. -->
            <data android:scheme="coffeeshop" android:host="server" />
        </intent-filter>
```

- [ ] **Step 4: The parser recognises it**

In `mobile/src/utils/parseDeepLink.ts`:

Replace:

```ts
 *
 * An https link is acted on only when it belongs to the ACTIVE server. Its
```

with:

```ts
 *
 * `coffeeshop://server/<host>` is a share link to a server. It carries an
 * address, not a token, and only ever fills in the "Choose a server" screen.
 *
 * An https link is acted on only when it belongs to the ACTIVE server. Its
```

Replace:

```ts
export interface DeepLinkData {
  type: 'verify' | 'magic-link' | 'password-reset' | 'other-server' | null;
  token: string | null;
```

with:

```ts
export interface DeepLinkData {
  type: 'verify' | 'magic-link' | 'password-reset' | 'other-server' | 'server' | null;
  token: string | null;
```

Replace:

```ts
  host?: string;
}
```

with:

```ts
  host?: string;
  /** Only for `server`: the address as written in the link, not yet checked. */
  address?: string;
}
```

Replace:

```ts
// Used when the caller does not say which server is active (tests, old callers).
const OFFICIAL_SERVER = 'https://coffeeshop.chat';

// First path segment (slug) → deep-link type. Covers both the emailed slugs and
```

with:

```ts
// Used when the caller does not say which server is active (tests, old callers).
const OFFICIAL_SERVER = 'https://coffeeshop.chat';
const SERVER_LINK_PREFIX = 'coffeeshop://server/';

// First path segment (slug) → deep-link type. Covers both the emailed slugs and
```

Replace:

```ts
 * - Custom scheme:   coffeeshop://verify-email/<token>  ·  coffeeshop://verify?token=xxx
 * - Universal Links: https://<active server>/verify-email/<token>  ·  /verify?token=xxx
```

with:

```ts
 * - Custom scheme:   coffeeshop://verify-email/<token>  ·  coffeeshop://verify?token=xxx
 * - Share link:      coffeeshop://server/<host>
 * - Universal Links: https://<active server>/verify-email/<token>  ·  /verify?token=xxx
```

Replace:

```ts
  try {
    if (url.startsWith('coffeeshop://')) {
```

with:

```ts
  try {
    if (url.startsWith(SERVER_LINK_PREFIX)) {
      const address = url.slice(SERVER_LINK_PREFIX.length).split('?')[0].replace(/\/+$/, '');
      return address ? {type: 'server', token: null, address} : {type: null, token: null};
    }
    if (url.startsWith('coffeeshop://')) {
```

- [ ] **Step 5: A link that arrives before the navigator exists is not lost**

In `mobile/src/navigation/navigationService.ts`:

Replace:

```ts
}

export function reset(state: any) {
  if (navigationRef.isReady()) {
```

with:

```ts
}

// A link can arrive before the navigator exists (a cold start from a link).
// The one most recent request waits here until the container says it is ready.
let pending: {name: string; params?: any} | null = null;

/** Like navigate(), but a request made before the navigator is ready is kept and carried out when it is. */
export function navigateWhenReady(name: string, params?: any) {
  if (navigationRef.isReady()) {
    (navigationRef as any).navigate(name, params);
  } else {
    pending = {name, params};
  }
}

/** Pass as NavigationContainer's onReady. */
export function flushPendingNavigation() {
  if (pending && navigationRef.isReady()) {
    const {name, params} = pending;
    pending = null;
    (navigationRef as any).navigate(name, params);
  }
}

export function reset(state: any) {
  if (navigationRef.isReady()) {
```

- [ ] **Step 6: Open Choose a server with the address filled in**

In `mobile/src/navigation/AppNavigator.tsx`:

Replace:

```tsx
import {useThemeContext} from '@contexts/ThemeContext';
import {navigationRef} from './navigationService';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
```

with:

```tsx
import {useThemeContext} from '@contexts/ThemeContext';
import {navigationRef, navigateWhenReady, flushPendingNavigation} from './navigationService';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
```

Replace:

```tsx
          }
        } else if (data.type === 'other-server' && data.host) {
```

with:

```tsx
          }
        } else if (data.type === 'server' && data.address) {
          // A share link only fills in the address. Checking it, and the
          // confirmation screen, still stand between the link and a switch.
          navigateWhenReady('ChooseServer', {address: data.address});
        } else if (data.type === 'other-server' && data.host) {
```

Replace:

```tsx
      ref={navigationRef}
      theme={isDarkMode ? cafeNavDarkTheme : cafeNavLightTheme}>
```

with:

```tsx
      ref={navigationRef}
      onReady={flushPendingNavigation}
      theme={isDarkMode ? cafeNavDarkTheme : cafeNavLightTheme}>
```

- [ ] **Step 7: Run tests and type-check**

Run: `cd mobile && npx jest src/utils/parseDeepLink.test.ts src/navigation/navigationService.test.ts src/utils/serverShareLink.test.ts src/utils/deepLinkHandler.test.ts && npx tsc --noEmit`
Expected: PASS (19 + 3 + 3 + 6 tests); `tsc` prints nothing.

- [ ] **Step 8: Commit**

```bash
git add mobile/android/app/src/main/AndroidManifest.xml mobile/src/utils/parseDeepLink.ts mobile/src/utils/parseDeepLink.test.ts mobile/src/navigation/navigationService.ts mobile/src/navigation/navigationService.test.ts mobile/src/utils/serverShareLink.test.ts mobile/src/navigation/AppNavigator.tsx
git commit -m "feat(mobile): coffeeshop://server/<host> share link opens Choose a server"
```

---

### Task 5: Push and Bean earning, only where they can work

**Files:**
- Create: `mobile/src/services/pushRegistration.ts`, `mobile/src/services/pushRegistration.test.ts`
- Modify: `mobile/src/contexts/NotificationContext.tsx`
- Create: `mobile/src/contexts/NotificationContext.test.tsx`
- Modify: `mobile/src/contexts/ServerContext.tsx`, `mobile/src/contexts/ServerContext.test.tsx`
- Modify: `mobile/src/services/attestation.ts`, `mobile/src/services/attestation.test.ts`
- Modify: `mobile/src/screens/main/SettingsScreen.tsx`, `mobile/src/screens/main/SettingsScreen.test.tsx`

**Interfaces:**
- Consumes: `isDefaultServer`, `getActiveServerInfo`, `loadActiveServerInfo` (Plan 2); `appFirebaseProjectId` (Task 2); `pushAllowed`, `attestationAllowed`, `PUSH_UNAVAILABLE_MESSAGE` (Task 1).
- Produces:
  - from `@services/pushRegistration`: `pushAvailableOnActiveServer(): Promise<boolean>`, `registerPushToken(token: string, withDeviceInfo: boolean): Promise<void>`, `unregisterPushFromActiveServer(): Promise<void>`
  - `useNotifications()` gains `pushAvailable: boolean | null`
  - `getAttestationToken()` resolves `null` on a server that does not offer Bean earning

One thing here is not in the spec. When the app leaves a server, it asks that server to forget this device's push token (`POST /api/notifications/unregister`, which already exists), best effort and for at most three seconds. Without it the server left behind would keep sending notifications, and tapping one would open a chat with a user id that means nothing on the server the app is now on. Switching back registers the token again, as every app start does.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/services/pushRegistration.test.ts`:

```ts
const mockPost = jest.fn();
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: {post: (...a: unknown[]) => mockPost(...a)},
}));
let mockDefault = true;
let mockInfo: unknown = null;
const mockLoadInfo = jest.fn();
jest.mock('./serverStore', () => ({
  isDefaultServer: () => mockDefault,
  loadActiveServerInfo: (...a: unknown[]) => mockLoadInfo(...a),
}));
let mockAppProject: string | null = 'app-project';
jest.mock('./appFirebase', () => ({appFirebaseProjectId: () => mockAppProject}));

import {
  pushAvailableOnActiveServer,
  registerPushToken,
  unregisterPushFromActiveServer,
} from './pushRegistration';

const infoWith = (pushProjectId: string | null) => ({
  features: {pushProjectId, beanEarning: false, voiceNotes: false},
});

beforeEach(async () => {
  mockPost.mockReset().mockResolvedValue({});
  await unregisterPushFromActiveServer(); // forget any token a previous test registered
  mockPost.mockClear();
  mockDefault = true;
  mockInfo = null;
  mockAppProject = 'app-project';
  mockLoadInfo.mockReset().mockImplementation(async () => mockInfo);
});

describe('pushAvailableOnActiveServer', () => {
  it('the default server: yes, without asking it anything', async () => {
    expect(await pushAvailableOnActiveServer()).toBe(true);
    expect(mockLoadInfo).not.toHaveBeenCalled();
  });

  it("another server: only when it sends through this app's Firebase project", async () => {
    mockDefault = false;
    mockInfo = infoWith('app-project');
    expect(await pushAvailableOnActiveServer()).toBe(true);
    mockInfo = infoWith('their-own-project');
    expect(await pushAvailableOnActiveServer()).toBe(false);
    mockInfo = infoWith(null);
    expect(await pushAvailableOnActiveServer()).toBe(false);
  });

  it('another server that could not be asked, or an app without Firebase: no', async () => {
    mockDefault = false;
    mockInfo = null;
    expect(await pushAvailableOnActiveServer()).toBe(false);
    mockInfo = infoWith('app-project');
    mockAppProject = null;
    expect(await pushAvailableOnActiveServer()).toBe(false);
  });
});

describe('registering and unregistering', () => {
  it('registers the token with the active server', async () => {
    await registerPushToken('device-token', true);
    expect(mockPost).toHaveBeenCalledWith(
      '/api/notifications/register',
      expect.objectContaining({fcmToken: 'device-token', platform: 'ios', deviceInfo: expect.any(Object)}),
    );
    await registerPushToken('device-token', false);
    expect(mockPost.mock.calls[1][1]).toEqual({fcmToken: 'device-token', platform: 'ios'});
  });

  it('unregisters the token it registered, once', async () => {
    await registerPushToken('device-token', false);
    mockPost.mockClear();
    await unregisterPushFromActiveServer();
    expect(mockPost).toHaveBeenCalledWith('/api/notifications/unregister', {fcmToken: 'device-token'});
    await unregisterPushFromActiveServer();
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it('does nothing when nothing was registered (or registering failed)', async () => {
    mockPost.mockRejectedValueOnce(new Error('500: boom'));
    await expect(registerPushToken('device-token', false)).rejects.toThrow('500: boom');
    mockPost.mockClear();
    await unregisterPushFromActiveServer();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('never throws, and does not wait more than three seconds for a server that does not answer', async () => {
    await registerPushToken('device-token', false);
    mockPost.mockRejectedValueOnce(new Error('Network request failed'));
    await expect(unregisterPushFromActiveServer()).resolves.toBeUndefined();

    await registerPushToken('device-token', false);
    jest.useFakeTimers();
    try {
      mockPost.mockReturnValueOnce(new Promise(() => {})); // never answers
      let done = false;
      const leaving = unregisterPushFromActiveServer().then(() => {
        done = true;
      });
      await Promise.resolve();
      expect(done).toBe(false);
      jest.advanceTimersByTime(3_000);
      await leaving;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
```

Create `mobile/src/contexts/NotificationContext.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';

const mockMessaging = {
  requestPermission: jest.fn(),
  hasPermission: jest.fn(),
  getToken: jest.fn(),
  onMessage: jest.fn(),
  onNotificationOpenedApp: jest.fn(),
  getInitialNotification: jest.fn(),
  onTokenRefresh: jest.fn(),
};
jest.mock('@react-native-firebase/messaging', () => {
  const messaging: any = () => mockMessaging;
  messaging.AuthorizationStatus = {NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2};
  return {__esModule: true, default: messaging};
});
let mockUser: {id: string} | null = {id: 'u1'};
jest.mock('./UserContext', () => ({useUser: () => ({user: mockUser})}));
jest.mock('@navigation/navigationService', () => ({navigate: jest.fn()}));
let mockAppProject: string | null = 'app-project';
jest.mock('@services/appFirebase', () => ({appFirebaseProjectId: () => mockAppProject}));
const mockPushAvailable = jest.fn();
const mockRegisterPushToken = jest.fn();
jest.mock('@services/pushRegistration', () => ({
  pushAvailableOnActiveServer: (...a: unknown[]) => mockPushAvailable(...a),
  registerPushToken: (...a: unknown[]) => mockRegisterPushToken(...a),
}));

import {NotificationProvider, useNotifications} from './NotificationContext';

let ctx: ReturnType<typeof useNotifications> | undefined;
function Probe() {
  ctx = useNotifications();
  return null;
}

let tree: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  await act(async () => {
    tree = renderer.create(
      <NotificationProvider>
        <Probe />
      </NotificationProvider>,
    );
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

beforeEach(() => {
  jest.clearAllMocks();
  ctx = undefined;
  mockUser = {id: 'u1'};
  mockAppProject = 'app-project';
  mockMessaging.hasPermission.mockResolvedValue(1); // already granted
  mockMessaging.requestPermission.mockResolvedValue(1);
  mockMessaging.getToken.mockResolvedValue('device-token');
  mockMessaging.onMessage.mockReturnValue(jest.fn());
  mockMessaging.onNotificationOpenedApp.mockReturnValue(jest.fn());
  mockMessaging.getInitialNotification.mockResolvedValue(null);
  mockMessaging.onTokenRefresh.mockReturnValue(jest.fn());
  mockRegisterPushToken.mockResolvedValue(undefined);
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  if (tree) {
    await act(async () => tree!.unmount());
    tree = undefined;
  }
  (console.log as jest.Mock).mockRestore();
});

describe('NotificationProvider — where push can work', () => {
  beforeEach(() => mockPushAvailable.mockResolvedValue(true));

  it('registers the device token with the server', async () => {
    await mount();
    expect(ctx?.pushAvailable).toBe(true);
    expect(ctx?.fcmToken).toBe('device-token');
    expect(mockRegisterPushToken).toHaveBeenCalledWith('device-token', true);
  });

  it('asks for permission when it has not been granted yet', async () => {
    mockMessaging.hasPermission.mockResolvedValue(0);
    await mount();
    expect(mockMessaging.requestPermission).toHaveBeenCalled();
  });
});

describe('NotificationProvider — on a server where push is not available', () => {
  beforeEach(() => mockPushAvailable.mockResolvedValue(false));

  it('registers nothing: the device token is neither fetched nor sent', async () => {
    await mount();
    expect(ctx?.pushAvailable).toBe(false);
    expect(mockMessaging.getToken).not.toHaveBeenCalled();
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
    expect(ctx?.fcmToken).toBeNull();
  });

  it('does not ask for a permission that would do nothing there', async () => {
    mockMessaging.hasPermission.mockResolvedValue(0);
    await mount();
    expect(mockMessaging.requestPermission).not.toHaveBeenCalled();
  });

  it('a token refreshed by Firebase is not sent either', async () => {
    await mount();
    const calls = mockMessaging.onTokenRefresh.mock.calls;
    const onRefresh = calls[calls.length - 1][0] as (token: string) => void;
    await act(async () => {
      onRefresh('new-device-token');
    });
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
  });
});
```

In `mobile/src/contexts/ServerContext.test.tsx`:

Replace:

```tsx
jest.mock('@services/attestation', () => ({clearAttestationCache: () => mockClearAttestationCache()}));
const mockMigrate = jest.fn();
```

with:

```tsx
jest.mock('@services/attestation', () => ({clearAttestationCache: () => mockClearAttestationCache()}));
const mockUnregisterPush = jest.fn();
jest.mock('@services/pushRegistration', () => ({
  unregisterPushFromActiveServer: (...args: unknown[]) => mockUnregisterPush(...args),
}));
const mockMigrate = jest.fn();
```

Replace:

```tsx
};

let clearedSessionsOn: string[] = [];

beforeEach(async () => {
  mockStore.clear();
```

with:

```tsx
};

let clearedSessionsOn: string[] = [];
let unregisteredPushOn: string[] = [];

beforeEach(async () => {
  mockStore.clear();
```

Replace:

```tsx
  clearedSessionsOn = [];
  jest.clearAllMocks();
  mockMigrate.mockResolvedValue(undefined);
```

with:

```tsx
  clearedSessionsOn = [];
  unregisteredPushOn = [];
  jest.clearAllMocks();
  mockUnregisterPush.mockImplementation(async () => {
    unregisteredPushOn.push(getActiveServer());
  });
  mockMigrate.mockResolvedValue(undefined);
```

Replace:

```tsx
    expect(mockStore.has('user:chat.example.org')).toBe(false);
    expect(clearedSessionsOn).toEqual([OTHER]); // only the server that said "no session"

    // Switching back goes straight in: the session for that server is still there.
```

with:

```tsx
    expect(mockStore.has('user:chat.example.org')).toBe(false);
    expect(clearedSessionsOn).toEqual([OTHER]); // only the server that said "no session"
    // The server being left was asked to stop pushing — while it was still the active one.
    expect(unregisteredPushOn).toEqual([DEFAULT_SERVER]);

    // Switching back goes straight in: the session for that server is still there.
```

Replace:

```tsx
    expect(mockClearPolicyCache).not.toHaveBeenCalled();
  });
```

with:

```tsx
    expect(mockClearPolicyCache).not.toHaveBeenCalled();
    expect(mockUnregisterPush).not.toHaveBeenCalled();
  });
```

In `mobile/src/services/attestation.test.ts`:

Replace:

```ts
}));

import { getAttestationToken, clearAttestationCache } from './attestation';
import { Platform } from 'react-native';

beforeEach(() => { mockRequestIntegrityToken.mockReset(); clearAttestationCache(); (Platform as any).OS = 'android'; });

describe('getAttestationToken', () => {
```

with:

```ts
}));

let mockDefaultServer = true;
let mockServerInfo: unknown = null;
const mockLoadServerInfo = jest.fn();
jest.mock('./serverStore', () => ({
  isDefaultServer: () => mockDefaultServer,
  getActiveServerInfo: () => mockServerInfo,
  loadActiveServerInfo: (...a: any[]) => mockLoadServerInfo(...a),
}));

import { getAttestationToken, clearAttestationCache } from './attestation';
import { Platform } from 'react-native';

beforeEach(() => {
  mockRequestIntegrityToken.mockReset();
  clearAttestationCache();
  (Platform as any).OS = 'android';
  mockDefaultServer = true;
  mockServerInfo = null;
  mockLoadServerInfo.mockReset().mockResolvedValue(null);
});

describe('getAttestationToken on a server that is not the default', () => {
  const infoWith = (beanEarning: boolean) => ({ features: { pushProjectId: null, beanEarning, voiceNotes: false } });
  beforeEach(() => { mockDefaultServer = false; mockRequestIntegrityToken.mockResolvedValue('TOKEN_1'); });

  it('sends nothing where the server does not offer Bean earning', async () => {
    mockServerInfo = infoWith(false);
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockRequestIntegrityToken).not.toHaveBeenCalled();
  });
  it('sends nothing when the server could not be asked', async () => {
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockLoadServerInfo).toHaveBeenCalledTimes(1);
    expect(mockRequestIntegrityToken).not.toHaveBeenCalled();
  });
  it('works as usual where the server says Bean earning is on', async () => {
    mockServerInfo = infoWith(true);
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'TOKEN_1', platform: 'android' });
    expect(mockLoadServerInfo).not.toHaveBeenCalled();
  });
  it('asks the server when its answer is not in memory yet', async () => {
    mockLoadServerInfo.mockResolvedValue(infoWith(true));
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'TOKEN_1', platform: 'android' });
  });
});

describe('getAttestationToken', () => {
```

In `mobile/src/screens/main/SettingsScreen.test.tsx`:

Replace:

```tsx
  });
});
```

with:

```tsx
  });
});

describe('SettingsScreen — push on this server', () => {
  it('offers the switch where push can work', async () => {
    const tree = await mount();
    expect(option(tree, 'Push Notifications').props.type).toBe('switch');
    expect(text(tree)).not.toContain('Push notifications are not available on this server');
  });

  it('says plainly when push is not available on this server, and offers no switch', async () => {
    mockNotifications = {hasPermission: false, requestPermission: jest.fn(), fcmToken: null, pushAvailable: false};
    const tree = await mount();
    expect(text(tree)).toContain('Push notifications are not available on this server');
    expect(option(tree, 'Push Notifications').props.type).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/services/pushRegistration.test.ts src/contexts/NotificationContext.test.tsx src/contexts/ServerContext.test.tsx src/services/attestation.test.ts src/screens/main/SettingsScreen.test.tsx`
Expected: FAIL — cannot find module `./pushRegistration`; the provider registers a token wherever it is; a switch does not unregister; attestation ignores the server; Settings always offers the push switch.

- [ ] **Step 3: Write the push service**

Create `mobile/src/services/pushRegistration.ts`:

```ts
import {Platform} from 'react-native';
import apiClient from './apiClient';
import {appFirebaseProjectId} from './appFirebase';
import {isDefaultServer, loadActiveServerInfo} from './serverStore';
import {pushAllowed} from '../utils/serverCopy';

const UNREGISTER_WAIT_MS = 3_000;

// The device token this app run has registered with the ACTIVE server, if any.
let registeredToken: string | null = null;

/**
 * Can push work on the active server? The default server: yes, as before. Any
 * other server: only when it says it sends through the Firebase project this
 * app was built with. Unknown (the server could not be asked) means no.
 */
export async function pushAvailableOnActiveServer(): Promise<boolean> {
  if (isDefaultServer()) {
    return true;
  }
  return pushAllowed(false, await loadActiveServerInfo(), appFirebaseProjectId());
}

/** Give the active server this device's push token. */
export async function registerPushToken(token: string, withDeviceInfo: boolean): Promise<void> {
  await apiClient.post('/api/notifications/register', {
    fcmToken: token,
    platform: Platform.OS,
    ...(withDeviceInfo ? {deviceInfo: {os: Platform.OS, osVersion: Platform.Version}} : {}),
  });
  registeredToken = token;
}

/**
 * Before leaving a server: ask it to stop sending pushes to this device, so a
 * notification from a server the app is no longer on cannot open the wrong
 * conversation. Best effort — never throws, and waits at most three seconds so
 * an unreachable server cannot hold up the switch.
 */
export async function unregisterPushFromActiveServer(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  if (!token) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    apiClient.post('/api/notifications/unregister', {fcmToken: token}).catch(() => {}),
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, UNREGISTER_WAIT_MS);
    }),
  ]);
  if (timer) {
    clearTimeout(timer);
  }
}
```

- [ ] **Step 4: `NotificationProvider` registers nothing where push cannot work**

In `mobile/src/contexts/NotificationContext.tsx`:

Replace:

```tsx
} from '@react-native-firebase/messaging';
import firebase from '@react-native-firebase/app';
import {useUser} from './UserContext';
import apiClient from '@services/apiClient';
import {navigate} from '@navigation/navigationService';
```

with:

```tsx
} from '@react-native-firebase/messaging';
import {useUser} from './UserContext';
import {appFirebaseProjectId} from '@services/appFirebase';
import {pushAvailableOnActiveServer, registerPushToken} from '@services/pushRegistration';
import {navigate} from '@navigation/navigationService';
```

Replace:

```tsx
  hasPermission: boolean;
  requestPermission: () => Promise<boolean>;
```

with:

```tsx
  hasPermission: boolean;
  /** Whether push can work on the active server; null until that is known. */
  pushAvailable: boolean | null;
  requestPermission: () => Promise<boolean>;
```

Replace:

```tsx
  const [hasPermission, setHasPermission] = useState(false);
  const {user} = useUser();

  /**
```

with:

```tsx
  const [hasPermission, setHasPermission] = useState(false);
  const {user} = useUser();
  // null = not known yet. This provider is remounted when the server changes
  // (ServerProvider), so the answer is about one server for its whole life.
  const [pushAvailable, setPushAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    pushAvailableOnActiveServer().then(available => {
      if (active) {
        setPushAvailable(available);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  /**
```

Replace:

```tsx
  const refreshToken = useCallback(async () => {
    try {
```

with:

```tsx
  const refreshToken = useCallback(async () => {
    // On a server where push cannot work, nothing is fetched and nothing is
    // registered: this device's token is never sent to it.
    if (!pushAvailable) {
      return;
    }
    try {
```

Replace:

```tsx
      // falls through to the normal getToken()/console.error path below.
      const apiKey = firebase.app().options.apiKey;
      if (!apiKey || apiKey.startsWith('YOUR_')) {
        console.log(
```

with:

```tsx
      // falls through to the normal getToken()/console.error path below.
      if (!appFirebaseProjectId()) {
        console.log(
```

Replace:

```tsx
      if (user && token) {
        await apiClient.post('/api/notifications/register', {
          fcmToken: token,
          platform: Platform.OS,
          deviceInfo: {
            os: Platform.OS,
            osVersion: Platform.Version,
          },
        });
        console.log('FCM token registered with backend');
```

with:

```tsx
      if (user && token) {
        await registerPushToken(token, true);
        console.log('FCM token registered with backend');
```

Replace:

```tsx
      console.error('Error getting FCM token:', error);
    }
  }, [user]);

  /**
```

with:

```tsx
      console.error('Error getting FCM token:', error);
    }
  }, [user, pushAvailable]);

  /**
```

Replace:

```tsx
      setFcmToken(token);

      if (user) {
        apiClient.post('/api/notifications/register', {
          fcmToken: token,
          platform: Platform.OS,
        });
      }
```

with:

```tsx
      setFcmToken(token);

      if (user && pushAvailable) {
        registerPushToken(token, false).catch(error => {
          console.error('Error registering refreshed FCM token:', error);
        });
      }
```

Replace:

```tsx
      unsubscribeOnTokenRefresh();
    };
  }, [user, refreshToken, handleNotificationPress]);

  /**
```

with:

```tsx
      unsubscribeOnTokenRefresh();
    };
  }, [user, pushAvailable, refreshToken, handleNotificationPress]);

  /**
```

Replace:

```tsx
  useEffect(() => {
    if (user && !hasPermission) {
      // Auto-request permission when user logs in
```

with:

```tsx
  useEffect(() => {
    // Not on a server where push cannot work: asking for a permission that
    // does nothing there would only confuse.
    if (user && !hasPermission && pushAvailable) {
      // Auto-request permission when user logs in
```

Replace:

```tsx
      });
    }
  }, [user, hasPermission, requestPermission, refreshToken]);

  const value: NotificationContextType = {
```

with:

```tsx
      });
    }
  }, [user, hasPermission, pushAvailable, requestPermission, refreshToken]);

  const value: NotificationContextType = {
```

Replace:

```tsx
    hasPermission,
    requestPermission,
```

with:

```tsx
    hasPermission,
    pushAvailable,
    requestPermission,
```

- [ ] **Step 5: A switch unregisters first**

In `mobile/src/contexts/ServerContext.tsx`:

Replace:

```tsx
import {clearAttestationCache} from '@services/attestation';
import {queryClient} from '@services/queryClient';
```

with:

```tsx
import {clearAttestationCache} from '@services/attestation';
import {unregisterPushFromActiveServer} from '@services/pushRegistration';
import {queryClient} from '@services/queryClient';
```

Replace:

```tsx
    }
    await setActiveServer(url, info);
```

with:

```tsx
    }
    // While still on the old server: ask it to stop pushing to this device.
    await unregisterPushFromActiveServer();
    await setActiveServer(url, info);
```

- [ ] **Step 6: No attestation where the server does not verify it**

In `mobile/src/services/attestation.ts`:

Replace:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';

const TTL_MS = 240_000; // 4 min — under the server's 5-min freshness window
```

with:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';
import { getActiveServerInfo, isDefaultServer, loadActiveServerInfo } from './serverStore';
import { attestationAllowed } from '../utils/serverCopy';

const TTL_MS = 240_000; // 4 min — under the server's 5-min freshness window
```

Replace:

```ts
): Promise<AttestationResult | null> {
  if (Platform.OS === 'android') return androidToken(userId, duelId);
```

with:

```ts
): Promise<AttestationResult | null> {
  // Where the server does not verify attestation there is nothing to earn, so
  // nothing is sent: no token on the answer, and no iOS key registration either.
  if (!(await earningSupported())) return null;
  if (Platform.OS === 'android') return androidToken(userId, duelId);
```

Replace:

```ts
  return null;
}
```

with:

```ts
  return null;
}

/** The default server: yes, as before. Any other: only when it says Bean earning is on. */
async function earningSupported(): Promise<boolean> {
  if (isDefaultServer()) return true;
  return attestationAllowed(false, getActiveServerInfo() ?? (await loadActiveServerInfo()));
}
```

`duelApi.answer()` needs no change: it already sends no attestation headers when `getAttestationToken()` resolves `null`, and the duel screens already cope with earning being off.

- [ ] **Step 7: Settings says so plainly**

In `mobile/src/screens/main/SettingsScreen.tsx`:

Replace:

```tsx
import {serverHost} from '@utils/serverAddress';
import {SettingsOption} from '@components/SettingsOption';
```

with:

```tsx
import {serverHost} from '@utils/serverAddress';
import {PUSH_UNAVAILABLE_MESSAGE} from '@utils/serverCopy';
import {SettingsOption} from '@components/SettingsOption';
```

Replace:

```tsx
  const {user, setUser, logout} = useUser();
  const {hasPermission, requestPermission, fcmToken} = useNotifications();
  const {themeMode, setThemeMode} = useThemeContext();
```

with:

```tsx
  const {user, setUser, logout} = useUser();
  const {hasPermission, requestPermission, fcmToken, pushAvailable} = useNotifications();
  const {themeMode, setThemeMode} = useThemeContext();
```

Replace:

```tsx
        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          <SettingsOption
            icon="bell"
            title="Push Notifications"
            subtitle={
              hasPermission
                ? 'Notifications enabled'
                : 'Tap to enable notifications'
            }
            type="switch"
            switchValue={hasPermission}
            onSwitchChange={async enabled => {
              if (enabled) {
                const granted = await requestPermission();
                if (!granted) {
                  Alert.alert(
                    'Permission Required',
                    'To enable notifications, please allow notification permission in your device settings.',
                    [
```

with:

```tsx
        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          {pushAvailable === false ? (
            <SettingsOption
              icon="bell-off"
              title="Push Notifications"
              subtitle={PUSH_UNAVAILABLE_MESSAGE}
              showChevron={false}
            />
          ) : (
            <SettingsOption
              icon="bell"
              title="Push Notifications"
              subtitle={
                hasPermission
                  ? 'Notifications enabled'
                  : 'Tap to enable notifications'
              }
              type="switch"
              switchValue={hasPermission}
              onSwitchChange={async enabled => {
                if (enabled) {
                  const granted = await requestPermission();
                  if (!granted) {
                    Alert.alert(
                      'Permission Required',
                      'To enable notifications, please allow notification permission in your device settings.',
                      [
                        {text: 'Cancel', style: 'cancel'},
                        {
                          text: 'Open Settings',
                          onPress: () => Linking.openSettings(),
                        },
                      ],
                    );
                  }
                } else {
                  Alert.alert(
                    'Disable Notifications',
                    'To disable notifications, please turn them off in your device settings.',
                    [
```

Replace:

```tsx
                  );
                }
              } else {
                Alert.alert(
                  'Disable Notifications',
                  'To disable notifications, please turn them off in your device settings.',
                  [
                    {text: 'Cancel', style: 'cancel'},
                    {
                      text: 'Open Settings',
                      onPress: () => Linking.openSettings(),
                    },
                  ],
                );
              }
            }}
          />

          {fcmToken && (
```

with:

```tsx
                  );
                }
              }}
            />
          )}

          {fcmToken && (
```

- [ ] **Step 8: Run tests, type-check, lint**

Run: `cd mobile && npx jest src/services/pushRegistration.test.ts src/contexts src/services/attestation.test.ts src/services/duelApi.test.ts src/screens/main/SettingsScreen.test.tsx && npx tsc --noEmit && npm run lint`
Expected: PASS (pushRegistration 7, NotificationContext 5, ServerContext 4, UserContext 3, WebSocketContext 17, attestation 17, duelApi 4, Settings 4); `tsc` prints nothing; lint exits 0 (warnings allowed).

- [ ] **Step 9: Commit**

```bash
git add mobile/src/services/pushRegistration.ts mobile/src/services/pushRegistration.test.ts mobile/src/contexts/NotificationContext.tsx mobile/src/contexts/NotificationContext.test.tsx mobile/src/contexts/ServerContext.tsx mobile/src/contexts/ServerContext.test.tsx mobile/src/services/attestation.ts mobile/src/services/attestation.test.ts mobile/src/screens/main/SettingsScreen.tsx mobile/src/screens/main/SettingsScreen.test.tsx
git commit -m "feat(mobile): push and Bean earning only on servers where they can work"
```

---

### Task 6: Another server's Terms

**Files:**
- Modify: `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx`
- Create: `mobile/src/screens/onboarding/TermsOfServiceScreen.test.tsx`

**Interfaces:**
- Consumes: `useServer()` (Plan 2); `serverHost` (Plan 2); `TERMS_UNAVAILABLE_MESSAGE` (Task 1); `fetchTos()` (already reads the active server since Plan 2).
- Produces: testIDs `text-terms-error`, `button-retry-terms`, `checkbox-accept-terms`, `button-accept-terms`.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/screens/onboarding/TermsOfServiceScreen.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Linking} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockFetchTos = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockServer = 'https://coffeeshop.chat';
let mockIsDefault = true;
let mockOnLinkPress: ((url: string) => boolean) | undefined;

jest.mock('@services/tosApi', () => ({fetchTos: (...a: unknown[]) => mockFetchTos(...a)}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: mockIsDefault, switchServer: jest.fn()}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: {userData: {username: 'walk_in', interests: ['Coffee'], ageAttested: true}}}),
}));
// The real renderer is not what is under test; keep the text and the link handler.
jest.mock('react-native-markdown-display', () => {
  const {Text} = require('react-native');
  return {
    __esModule: true,
    default: (props: {children: string; onLinkPress: (url: string) => boolean}) => {
      mockOnLinkPress = props.onLinkPress;
      return <Text>{props.children}</Text>;
    },
  };
});

import {TermsOfServiceScreen} from './TermsOfServiceScreen';

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <TermsOfServiceScreen />
      </PaperProvider>,
    );
  });
  mounted = tree;
  return tree;
};
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted!.unmount());
    mounted = undefined;
  }
});
const node = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID).length > 0;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  await act(async () => {
    await node(tree, testID).props.onPress();
  });
};

let openURL: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockServer = 'https://coffeeshop.chat';
  mockIsDefault = true;
  mockOnLinkPress = undefined;
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
});
afterEach(() => {
  openURL.mockRestore();
});

const onOtherServer = () => {
  mockServer = 'https://chat.example.org';
  mockIsDefault = false;
};

describe('TermsOfServiceScreen — the default server', () => {
  it('falls back to the built-in summary when the Terms cannot be loaded', async () => {
    mockFetchTos.mockRejectedValue(new Error('Network request failed'));
    const tree = await mount();
    expect(text(tree)).toContain("couldn't load the full Terms");
    expect(text(tree)).toContain('1. User Conduct');
    expect(has(tree, 'text-terms-error')).toBe(false);
    expect(node(tree, 'checkbox-accept-terms').props.disabled).toBe(false);
  });
});

describe("TermsOfServiceScreen — another server's Terms", () => {
  beforeEach(onOtherServer);

  it("shows that server's Terms", async () => {
    mockFetchTos.mockResolvedValue('# Riverside Café house rules');
    const tree = await mount();
    expect(text(tree)).toContain('Riverside Café house rules');
    expect(has(tree, 'text-terms-error')).toBe(false);
  });

  it('STOPS sign-up when they cannot be loaded: no summary, nothing to accept', async () => {
    mockFetchTos.mockRejectedValue(new Error('Network request failed'));
    const tree = await mount();
    expect(has(tree, 'text-terms-error')).toBe(true);
    expect(text(tree)).toContain("Couldn't load this server's Terms.");
    expect(text(tree)).not.toContain('1. User Conduct'); // the summary is the default server's, not theirs
    expect(node(tree, 'checkbox-accept-terms').props.disabled).toBe(true);
    expect(node(tree, 'button-accept-terms').props.disabled).toBe(true);
  });

  it('"Try again" loads them and lets sign-up continue', async () => {
    mockFetchTos.mockRejectedValueOnce(new Error('Network request failed'));
    const tree = await mount();
    mockFetchTos.mockResolvedValue('# Riverside Café house rules');
    await press(tree, 'button-retry-terms');
    expect(mockFetchTos).toHaveBeenCalledTimes(2);
    expect(has(tree, 'text-terms-error')).toBe(false);
    expect(text(tree)).toContain('Riverside Café house rules');

    await press(tree, 'checkbox-accept-terms');
    await press(tree, 'button-accept-terms');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Location', expect.anything());
  });

  it('links point at that server, not at the default one', async () => {
    mockFetchTos.mockResolvedValue('See the [Privacy Policy](/PRIVACY.md).');
    const tree = await mount();

    mockOnLinkPress!('/PRIVACY.md');
    expect(openURL).toHaveBeenLastCalledWith('https://chat.example.org/PRIVACY.md');
    mockOnLinkPress!('https://elsewhere.example/page');
    expect(openURL).toHaveBeenLastCalledWith('https://elsewhere.example/page');

    for (const [label, path] of [
      ['Terms', '/terms'],
      ['Privacy Policy', '/privacy'],
      ['Child Safety Policy', '/child-safety'],
    ]) {
      const link = tree.root.findAll(n => n.props.children === label && typeof n.props.onPress === 'function')[0];
      link.props.onPress();
      expect(openURL).toHaveBeenLastCalledWith(`https://chat.example.org${path}`);
    }
    expect(JSON.stringify(openURL.mock.calls)).not.toContain('coffeeshop.chat');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest src/screens/onboarding/TermsOfServiceScreen.test.tsx`
Expected: FAIL — the screen does not call `useServer`, shows the built-in summary on every server, and its links point at `https://coffeeshop.chat`.

- [ ] **Step 3: Links to the active server; no summary anywhere but the default server**

In `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx`:

Replace:

```tsx
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';

type TermsRouteParams = {Terms: {userData?: AnonymousSignupData}};
```

with:

```tsx
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {useServer} from '@contexts/ServerContext';
import {serverHost} from '@utils/serverAddress';
import {TERMS_UNAVAILABLE_MESSAGE} from '@utils/serverCopy';

type TermsRouteParams = {Terms: {userData?: AnonymousSignupData}};
```

Replace:

```tsx
  const [tosLoading, setTosLoading] = useState(true);
  const userData = route.params?.userData;
```

with:

```tsx
  const [tosLoading, setTosLoading] = useState(true);
  const [tosFailed, setTosFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const {server, isDefault} = useServer();
  const userData = route.params?.userData;
```

Replace:

```tsx
    let cancelled = false;
    fetchTos()
```

with:

```tsx
    let cancelled = false;
    setTosLoading(true);
    setTosFailed(false);
    fetchTos()
```

Replace:

```tsx
      .catch(() => {
        // Offline / server unreachable: fall back to the built-in summary —
        // signup must never hard-block on connectivity (spec §3).
        if (!cancelled) {
          setTosContent(null);
        }
```

with:

```tsx
      .catch(() => {
        // Offline / server unreachable. On the default server the built-in
        // summary stands in, so sign-up never hard-blocks on connectivity. That
        // summary is the default server's own, though: on any other server
        // sign-up stops until that server's Terms can be read (see `blocked`).
        if (!cancelled) {
          setTosContent(null);
          setTosFailed(true);
        }
```

Replace:

```tsx
      cancelled = true;
    };
  }, []);

  const handleAccept = () => {
```

with:

```tsx
      cancelled = true;
    };
  }, [attempt]);

  // Nobody can accept Terms they were not shown.
  const blocked = tosFailed && !isDefault;

  const handleAccept = () => {
```

Replace:

```tsx
                  onLinkPress={url => {
                    Linking.openURL(
                      url.startsWith('/') ? `https://coffeeshop.chat${url}` : url,
                    );
                    return false; // we handled it — suppress the default handler
```

with:

```tsx
                  onLinkPress={url => {
                    Linking.openURL(url.startsWith('/') ? `${server}${url}` : url);
                    return false; // we handled it — suppress the default handler
```

Replace:

```tsx
                </Markdown>
              ) : (
```

with:

```tsx
                </Markdown>
              ) : blocked ? (
                <View>
                  <Text style={{color: theme.colors.error}} testID="text-terms-error">
                    ✕ {TERMS_UNAVAILABLE_MESSAGE}
                  </Text>
                  <Button
                    mode="outlined"
                    onPress={() => setAttempt(n => n + 1)}
                    style={styles.retryButton}
                    testID="button-retry-terms">
                    Try again
                  </Button>
                </View>
              ) : (
```

Replace:

```tsx
                    Summary — couldn't load the full Terms. The complete, current
                    Terms are at coffeeshop.chat/terms.
                  </Text>
```

with:

```tsx
                    Summary — couldn't load the full Terms. The complete, current
                    Terms are at {serverHost(server)}/terms.
                  </Text>
```

Replace:

```tsx
              onPress={() => setAccepted(!accepted)}
              disabled={tosLoading}
              style={styles.checkboxItem}
```

with:

```tsx
              onPress={() => setAccepted(!accepted)}
              disabled={tosLoading || blocked}
              style={styles.checkboxItem}
```

Replace:

```tsx
              accessibilityLabel="I have read and accept the Terms of Service and Privacy Policy"
              accessibilityState={{checked: accepted, disabled: tosLoading}}
              android_ripple={{color: theme.colors.outline}}>
              <View pointerEvents="none" style={styles.checkboxRow}>
                <Checkbox status={accepted ? 'checked' : 'unchecked'} disabled={tosLoading} />
                <Text
```

with:

```tsx
              accessibilityLabel="I have read and accept the Terms of Service and Privacy Policy"
              accessibilityState={{checked: accepted, disabled: tosLoading || blocked}}
              android_ripple={{color: theme.colors.outline}}
              testID="checkbox-accept-terms">
              <View pointerEvents="none" style={styles.checkboxRow}>
                <Checkbox status={accepted ? 'checked' : 'unchecked'} disabled={tosLoading || blocked} />
                <Text
```

Replace:

```tsx
                    {
                      color: tosLoading
                        ? theme.colors.onSurfaceDisabled
                        : theme.colors.onSurface,
                    },
```

with:

```tsx
                    {
                      color:
                        tosLoading || blocked
                          ? theme.colors.onSurfaceDisabled
                          : theme.colors.onSurface,
                    },
```

Replace:

```tsx
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL('https://coffeeshop.chat/terms')}>
              Terms
```

with:

```tsx
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL(`${server}/terms`)}>
              Terms
```

Replace:

```tsx
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL('https://coffeeshop.chat/privacy')}>
              Privacy Policy
```

with:

```tsx
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL(`${server}/privacy`)}>
              Privacy Policy
```

Replace:

```tsx
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL('https://coffeeshop.chat/child-safety')}>
              Child Safety Policy
```

with:

```tsx
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL(`${server}/child-safety`)}>
              Child Safety Policy
```

Replace:

```tsx
              onPress={handleAccept}
              disabled={!accepted || tosLoading}
              style={styles.ctaButton}
              contentStyle={styles.ctaContent}>
              Accept & Continue
```

with:

```tsx
              onPress={handleAccept}
              disabled={!accepted || tosLoading || blocked}
              style={styles.ctaButton}
              contentStyle={styles.ctaContent}
              testID="button-accept-terms">
              Accept & Continue
```

Replace:

```tsx
  },
  summaryNotice: {
```

with:

```tsx
  },
  retryButton: {
    marginTop: 12,
    alignSelf: 'flex-start',
  },
  summaryNotice: {
```

- [ ] **Step 4: Run tests and type-check**

Run: `cd mobile && npx jest src/screens/onboarding && npx tsc --noEmit`
Expected: PASS (Terms 5, Location 7); `tsc` prints nothing.

Run: `grep -rn "coffeeshop\.chat" mobile/src mobile/App.tsx | grep -v "\.test\."`
Expected: two lines — `RELEASE_SERVER` in `services/serverStore.ts` and `OFFICIAL_SERVER` in `utils/parseDeepLink.ts`.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/screens/onboarding/TermsOfServiceScreen.tsx mobile/src/screens/onboarding/TermsOfServiceScreen.test.tsx
git commit -m "feat(mobile): Terms links follow the server; sign-up stops when another server's Terms cannot be read"
```

---

### Task 7: Self-hosting guide, on-device verification, knowledge base

**Files:**
- Create: `docs/03_hosting/08_run_your_own_server.md`
- Modify: `docs/main.md`, `README.md`, `mobile/README.md`, `CLAUDE.md`, `docs/01_development/05_mobile_app.md`, `docs/01_development/02_repo_structure.md`, `docs/01_development/09_play_store_release.md`, `docs/00_overview/04_roadmap.md`

- [ ] **Step 1: Verify on the emulator, against two local servers**

Two servers need two **host names**: cookies are kept per host name and ignore the port, so two servers on `10.0.2.2` would share a sign-in. Use `10.0.2.2` for the first and your computer's LAN address for the second (on macOS: `ipconfig getifaddr en0`; written `<LAN>` below).

```bash
adb shell dumpsys package com.coffeeshopmobile | grep -E "versionName|lastUpdateTime"
grep -n "USE_PRODUCTION_SERVER\|DEV_SERVER_PORT" mobile/src/config/devServer.ts
```

Set `USE_PRODUCTION_SERVER = false` in `mobile/src/config/devServer.ts` for this test only (**do not commit it**). Start both servers and the app:

```bash
PORT=5001 npm run dev            # server A — repo root, own terminal — the app's default in this dev build
PORT=5002 npm run dev            # server B — repo root, own terminal — reached as http://<LAN>:5002
cd mobile && npm run start       # Metro
cd mobile && npm run android     # debug build (this plan changes AndroidManifest.xml: a rebuild is required)
```

Both servers use the same dev database here, so they show the same name and joining rule; what differs is the address, and that is what the app keys everything on. In the web admin panel of either (`http://localhost:5001<ADMIN_PANEL_PATH>`, Joining tab) set a server name, an operator and a contact so the confirmation screen has something to show.

Start from a clean app: `adb shell pm clear com.coffeeshopmobile`.

| # | Do | Expected |
|---|---|---|
| 1 | Open the app | Welcome screen. Under the card: "Server: 10.0.2.2:5001" and "Use a different server". |
| 2 | Sign up on server A; reach the main tabs | — |
| 3 | Profile → Settings | A SERVER section: "Server  10.0.2.2:5001" and "Switch server". The Push Notifications row is the usual switch. |
| 4 | Switch server → type `http://<LAN>:5002` → Check server | Confirm the server: the name, `<LAN>:5002`, "Run by", "Contact", "Who can join"; the warning that it is run by someone else; push, Beans and emailed login links marked as not working. |
| 5 | Continue to their Terms | Server B's **welcome screen** ("Server: `<LAN>`:5002"). Not signed in. |
| 6 | Sign up on server B with a different name; open Settings | "Push notifications are not available on this server" instead of the switch. |
| 7 | Settings → Switch server | "Servers you have used" lists `10.0.2.2:5001`. Tap it. |
| 8 | — | Straight into the main tabs as the **server A** user — no sign-in. |
| 9 | Switch back to B the same way (it is now in the list) | Straight in as the server B user. |
| 10 | On B: Settings → Logout (B's welcome screen). Use a different server → `http://10.0.2.2:5001` → Check server → Use this server | The confirmation screen for the default server has no warning. Then straight into the main tabs as the server A user: logging out of one server leaves the other alone. |
| 11 | Share link, app open: `adb shell am start -W -a android.intent.action.VIEW -d "coffeeshop://server/http://<LAN>:5002" com.coffeeshopmobile` | Choose a server opens with the address filled in. Nothing has switched: go back and Settings still shows server A. |
| 12 | Share link, cold start: `adb shell am force-stop com.coffeeshopmobile`, then the same `am start` | The app starts and shows Choose a server with the address filled in. |
| 13 | Choose a server → `http://10.0.2.2:5999` → Check server | Inline error "Couldn't reach that server. …". |
| 14 | Choose a server → `example.org` → Check server | Inline error "No CoffeeShop server was found at that address." |
| 15 | Stop server B, set `API_VERSION = 2` in `shared/constants.ts` (**do not commit it**), start B again, check `http://<LAN>:5002` | Warn callout "This server needs a newer version of the app. …". Revert the constant and restart B. |
| 16 | Go to server B (Settings → Switch server → tap it): its welcome screen, signed out since step 10. Tap Start Brewing and fill in the Landing step. **Before** going on to the Terms step, stop server B; then continue | "Couldn't load this server's Terms. …" with Try again; no summary; the checkbox and Accept are disabled. Start B again, Try again → the Terms load and can be accepted. |

What this table cannot show: that no push token and no attestation header reach server B. A debug build has no real Firebase configuration and the emulator has no Play Integrity, so neither is sent to *any* server. Those two rules rest on Jest (`pushRegistration.test.ts`, `NotificationContext.test.tsx`, `attestation.test.ts`) until a release build meets a second real server.

If the emulator shows a black screen or `adb` hangs, see the emulator notes in `mobile/README.md`.

Revert `USE_PRODUCTION_SERVER` to `true` and `API_VERSION` to `1`; confirm `git status --short mobile/src/config/devServer.ts shared/constants.ts` prints nothing.

**Not checked here, and to be said so in the roadmap:** iOS (the share link, the cookie removal and the screens were run under Jest only); a release build, where `http://` addresses are refused and only real https servers can be tried; push actually arriving on a non-default server that shares the app's Firebase project.

- [ ] **Step 2: Write the self-hosting guide**

Create `docs/03_hosting/08_run_your_own_server.md`:

````markdown
# Run Your Own Server

CoffeeShop.chat is open source (AGPL-3.0-or-later), and the official mobile app is not tied to
one server. On its welcome screen a person can tap **Use a different server**, type your server's
address (or open a link you gave them), read who runs it, and join. This page is for the person
running that server.

It sits on top of two pages that already exist: [Running with Docker](./05_running_with_docker.md)
(what the stack is) and [Hetzner Deployment](./06_hetzner_deployment.md) (a worked single-VPS
runbook; the steps are the same on any Linux host with Docker).

## 1. What you need

- A host name you control, pointing at a Linux host with Docker, with ports 80 and 443 open.
- **HTTPS.** The app refuses plain `http://` servers. The bundled Caddy container gets a
  certificate by itself once DNS points at the host.
- **One host name per server.** Sign-in cookies are kept per host name and ignore the port, so two
  servers on the same name with different ports would share a sign-in. Give each its own name.

## 2. Bring up the stack

```bash
git clone <repo-url> coffeeshop && cd coffeeshop
cp .env.production.example .env.production && chmod 600 .env.production
```

In `.env.production`, these are the settings that matter on a server of your own:

| Setting | Set it to |
|---|---|
| `POSTGRES_PASSWORD`, and the same password inside `DATABASE_URL` | `openssl rand -hex 24` |
| `IP_HASH_SECRET` | `openssl rand -hex 32` |
| `ALLOWED_ORIGINS` | your own origin, e.g. `https://chat.example.org` |
| `CANONICAL_HOST` | your host name, e.g. `chat.example.org` — left as it is, an http→https redirect for an unknown `Host` header would send people to coffeeshop.chat |
| `APP_URL` | `https://chat.example.org` — the base of every link in the emails your server sends |
| `RESEND_API_KEY` + `FROM_EMAIL` | a sender you have verified with Resend. Without them no email goes out: no login links, no password reset, no emailed invitations |
| `INVITE_GATE_ENABLED` | `true` if the server should start invitation-only. It only sets the first joining rule; step 4 replaces it |
| `ADMIN_PANEL_PATH` | optional: an address of your own for the admin panel |

In `deploy/Caddyfile`, replace the site address with your host name and the `email` in the global
block with your own (it receives certificate notices).

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
curl -sS https://chat.example.org/api/health
curl -sS https://chat.example.org/api/server-info
```

The last command must answer with JSON that contains `"software":"coffeeshop"`. That answer is
what the app checks before it will connect.

## 3. Create your admin account

Run `scripts/createAdmin.ts` where `DATABASE_URL` points at your server's database — for the
Docker stack, inside the `app` container:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec app \
  npx tsx scripts/createAdmin.ts --email you@example.org
```

Roles, password rules and the panel's address are in
[User and Admin Management](../07_business_process/02_user_and_admin_management.md).

## 4. Say who you are, and who may join

Sign in to the admin panel and open the **Joining** tab.

- **Server** — the name people see, who runs it, and a contact. All three are public: the app
  shows them on its confirmation screen before anyone joins. Leave the name empty and people see
  your host name.
- **Who can join** — anyone, people with an invitation code, people who are at your venue, or
  either of the last two. See [API and WebSocket Reference](../01_development/06_api_and_websocket.md)
  ("Invite gate") for exactly how each rule behaves. Two things to know about the venue rules:
  a phone's location can be faked, and the venue's position can be worked out by anyone — never
  use a private address.

Both apply at once; nothing needs a restart.

## 5. Your own Terms, Privacy Policy and Child Safety Policy

The three documents in `client/public/` — `TOS.md`, `PRIVACY.md`, `CHILD-SAFETY.md` — are
**CoffeeShop.chat's**. They name its operator, its jurisdiction and its promises. Replace all
three with your own before you let anyone in, then rebuild (`up -d --build`).

The app shows your `TOS.md` at sign-up and will not let anyone create an account on your server
if it cannot load that file.

You are the operator: reports, blocks and moderation on your server come to you (the admin
panel's Reports and Posts tabs), and so do the legal duties that go with hosting other people's
messages. CoffeeShop.chat cannot see or act on anything on your server, and the app tells people
so before they join.

## 6. What the official app does, and does not do, on your server

| | On your server |
|---|---|
| Chat, the local feed, trivia duels, friends, profiles | Work |
| Signing up, logging in with a password | Work |
| Your joining rule, including "nearby" | Works |
| **Push notifications** | **Do not work.** The app can receive push only through the Firebase project it was built with; your server would have to send through that same project, which only its owner can arrange. The app registers no device token with your server and says so in Settings |
| **Earning Beans** | **Does not work.** Earning needs device attestation that is tied to the official app's store listing. The app sends no attestation to a server that reports `features.beanEarning: false` |
| Emailed login and verification links | Open **your website** in the browser, not the app. Password login in the app works |
| Being listed anywhere | No. There is no directory of servers. People reach yours by typing its address or opening a link |

To get push and Bean earning on your own server you need your own build of the app: change
`RELEASE_SERVER` in `mobile/src/services/serverStore.ts`, use your own Firebase project and your
own store listing. See `mobile/README.md`.

## 7. Give people the address

Either tell them the host name to type, or give them a link:

```
coffeeshop://server/chat.example.org
```

Opening it on a phone with the app installed shows the app's "Choose a server" screen with your
address filled in. The person still has to check it and confirm; a link never switches anyone by
itself. The link is a custom scheme on purpose, so that it keeps working whatever happens to any
one website — which also means it is not clickable everywhere (some chat apps do not link
`coffeeshop://`). The host name always works.

## 8. Trivia questions

**No trivia questions are in this repository.** A new server starts with a small seed set, and
you fill the pool yourself with the import and generation scripts (`README.md` → "Trivia
content", and the commands in `CLAUDE.md`). The sources those scripts can pull from carry their
own licences; meeting them on your server is your responsibility.

## 9. Keeping it running

Backups, updates and monitoring are the same as for any instance of this stack:
[Hetzner Deployment](./06_hetzner_deployment.md) (B8, B9) and the pages under
`docs/05_operations/`.

The interface between the app and your server has a version number, `apiVersion`, in
`GET /api/server-info`. It rises only when a change would break an installed app. Stay on a
release whose `apiVersion` the current app understands: an app that meets a higher number refuses
the server and asks the person to update.
````

- [ ] **Step 3: Link the guide**

In `docs/main.md`, add directly after the line `- [06 Hetzner Deployment](./03_hosting/06_hetzner_deployment.md)`:

```markdown
- [08 Run Your Own Server](./03_hosting/08_run_your_own_server.md)
```

In `README.md`, replace:

```markdown
- Running your own production instance — [`docs/03_hosting/`](docs/03_hosting/)
```

with:

```markdown
- Running your own server, which the official app can connect to —
  [`docs/03_hosting/08_run_your_own_server.md`](docs/03_hosting/08_run_your_own_server.md)
  (the rest of [`docs/03_hosting/`](docs/03_hosting/) has the deployment detail)
```

- [ ] **Step 4: `mobile/README.md`**

Add this section directly before the heading `## Invite gate — on-device verification (manual; not in CI)`:

```markdown
## Choose a server — on-device verification (manual; not in CI)

The app can talk to a server other than the default one. Jest covers the address handling, the
two screens, the switch, and the push / Bean / Terms rules; what it cannot show is real cookies,
real navigation after a switch, and the share link reaching the app.

Use two **local** servers, never production. They need two host names, because cookies are kept
per host name and ignore the port: `10.0.2.2:5001` (the dev default) and
`http://<your LAN address>:5002`.

1. `USE_PRODUCTION_SERVER = false`; `PORT=5001 npm run dev` and `PORT=5002 npm run dev`;
   rebuild the app (`npm run android`); `adb shell pm clear com.coffeeshopmobile`.
2. Welcome screen shows "Server: 10.0.2.2:5001" and "Use a different server". Sign up.
3. Settings → Switch server → `http://<LAN>:5002` → Check server → the confirmation screen
   (name, operator, contact, joining rule, the warning, what does not work) → Continue to their
   Terms → the other server's welcome screen. Sign up there.
4. Settings there says "Push notifications are not available on this server".
5. Settings → Switch server → tap `10.0.2.2:5001` under "Servers you have used" → straight in,
   still signed in. Switch back the same way → still signed in there too.
6. Log out on one server; the other stays signed in.
7. `adb shell am start -W -a android.intent.action.VIEW -d "coffeeshop://server/http://<LAN>:5002" com.coffeeshopmobile`
   → Choose a server with the address filled in, nothing switched. Repeat after
   `adb shell am force-stop com.coffeeshopmobile` (cold start).
8. Unreachable (`http://10.0.2.2:5999`), not a server (`example.org`), too new (start a server
   with `API_VERSION = 2` in `shared/constants.ts`, uncommitted) each show their own message.

Known unknowns: iOS has been run under Jest only; a release build refuses `http://`, so these
steps need real https servers there.

A fork that wants its own default server changes `RELEASE_SERVER` in
`src/services/serverStore.ts`, and for push and Bean earning also its Firebase project and store
listing.

---

```

- [ ] **Step 5: `CLAUDE.md`**

In the `### Mobile (\`/mobile/src\`)` list, add these bullets directly after the bullet that begins `` - `contexts/ServerContext.tsx` - `` (added by Plan 2):

```markdown
- `screens/server/ChooseServerScreen.tsx` → `ConfirmServerScreen.tsx` - choosing a server. Reached from the welcome screen ("Use a different server"), from Settings ("Switch server", which also lists the servers this device has used) and from a `coffeeshop://server/<host>` link. Choose normalises and checks the address (`fetchServerInfo`); Confirm shows the name, operator, contact, joining rule, a fixed "run by someone else" warning and what does not work there. **Only Confirm's button switches** (plus one tap on a server already used). Both are registered in the root stack outside the signed-in / signed-out branches. Words and rules are pure functions in `utils/serverCopy.ts`.
- `services/pushRegistration.ts` + `services/appFirebase.ts` - push only where it can work: `pushAvailableOnActiveServer()` is true on the default server and, elsewhere, only when the server's `features.pushProjectId` equals `appFirebaseProjectId()`. `NotificationContext` exposes `pushAvailable` and neither fetches nor sends the device token (nor asks for the permission) when it is false. `switchServer` calls `unregisterPushFromActiveServer()` first (best effort, 3 s) so the server being left stops pushing to this device.
- `navigation/navigationService.ts` - `navigateWhenReady()` keeps one navigation request made before the navigator exists (a cold start from a link) and `flushPendingNavigation()` (the container's `onReady`) carries it out.
```

In the bullet that begins `` - `services/attestation.ts` - ``, add at the end:

```markdown
 On a server other than the default it returns `null` unless that server reports `features.beanEarning: true` — no attestation header, and no iOS key registration, goes to a server that does not verify it.
```

In the bullet that begins `` - `services/tosApi.ts` - ``, add at the end:

```markdown
 The built-in summary is the default server's own: on any other server a failed fetch stops sign-up with an error and a "Try again" button, and the screen's links point at the active server.
```

Add this section directly before the `### Beans Economy (Phase 2a)` heading (after the "Server info and API version" section added by Plan 1):

```markdown
### Choose a server (mobile)
- The official app can talk to any server that answers `GET /api/server-info` with `software: 'coffeeshop'` and an `apiVersion` it understands. One server at a time; each keeps its own sign-in on the device. No directory: an address is typed, or arrives in a `coffeeshop://server/<host>` link (custom scheme on purpose — it must outlive any one domain). Android needs the `server` host in `AndroidManifest.xml`; iOS registers the scheme for any host. Pinned by `mobile/src/utils/serverShareLink.test.ts`.
- **A link never switches server.** It fills in the address; the check and the confirmation screen always follow.
- **A link's token goes only to the server that issued it.** `parseDeepLink(url, activeServer)` returns `other-server` (no token) for an https link whose host is not the active server.
- **Cookies are per host name, not per port.** Two servers on one host name share a cookie jar. Treat a host name as one server; test two local servers as `10.0.2.2` and the computer's LAN address.
- What differs off the default server: no push unless the server shares the app's Firebase project, no Bean earning unless the server verifies attestation, emailed login links open the browser (the app's verified App Link is for the default host only), and sign-up stops if `/TOS.md` cannot be loaded. The 18+ confirmation is in the app for every server.
- Self-hosting guide: `docs/03_hosting/08_run_your_own_server.md`.

```

- [ ] **Step 6: Knowledge base**

In `docs/01_development/05_mobile_app.md`:

Add directly after the `screens/onboarding/` table (before the line `**\`screens/main/\`**`):

```markdown
**`screens/server/`**

| File | Description |
|------|-------------|
| `ChooseServerScreen.tsx` | Type a server address (fixed `https://` prefix) or arrive with one from a `coffeeshop://server/<host>` link; "Check server" asks the server what it is. Inline errors for a bad address, an unreachable server and "not a CoffeeShop server"; a `WarnCallout` when the server needs a newer app. Opened from Settings it also lists the servers this device has used — one tap switches back |
| `ConfirmServerScreen.tsx` | Name, address, operator, contact and joining rule of the server just checked; a fixed warning that it is run by someone else; what works there and what does not. Its button is the only thing that switches server |

```

In the `screens/main/` table, replace the `SettingsScreen.tsx` row with:

```markdown
| `SettingsScreen.tsx` | App settings, including a Server section (current server, "Switch server") and, where push cannot work, "Push notifications are not available on this server" in place of the switch |
```

In the "Choosing a server" section added by Plan 2, add these bullets at the end of its list (before the `---`):

```markdown
- **Choosing.** From the welcome screen ("Use a different server") or Settings ("Switch server"):
  `ChooseServerScreen` checks the address, `ConfirmServerScreen` shows who runs the server and what
  does not work there, and only its button switches. A `coffeeshop://server/<host>` link opens the
  first screen with the address filled in and switches nothing by itself.
- **What differs on a server that is not the default.** Push: the device token is registered only
  when the server's `features.pushProjectId` is the Firebase project the app was built with
  (`services/pushRegistration.ts`); otherwise nothing is registered and Settings says so. Bean
  earning: no attestation headers unless `features.beanEarning` is true. Emailed login links open
  that server's website. Terms: if the server's `/TOS.md` cannot be loaded, sign-up stops — the
  built-in summary is the default server's and is never shown for another.
- **Leaving a server.** The app asks it to forget this device's push token first (best effort), so
  a notification from a server the app is no longer on cannot open the wrong conversation.
- **Running a server of your own:** [Run Your Own Server](../03_hosting/08_run_your_own_server.md).
```

In `docs/01_development/02_repo_structure.md`, in the mobile tree, add directly after the line that begins `                      #   main/FriendsScreen.tsx`:

```
                      #   server/ChooseServerScreen.tsx — type or receive a server address, check it
                      #   server/ConfirmServerScreen.tsx — who runs the server, what works there; the
                      #     only button that switches server
```

and directly after the line that begins `                      #   serverAddress.ts` and its continuation line (added by Plan 2):

```
                      #   serverCopy.ts — pure: choose-a-server messages, pushAllowed / attestationAllowed,
                      #     the "what works here" lines
```

and directly after the line that begins `                      #   legacySignInMigration.ts` (added by Plan 2):

```
                      #   pushRegistration.ts — push only where it can work; unregister before leaving a server
                      #   appFirebase.ts — the Firebase project this build was made with
```

In `docs/01_development/09_play_store_release.md`, add this section directly before the `## Related` heading (and its preceding `---`):

```markdown
## If a reviewer asks about servers chosen by the user

The app can connect to a server other than coffeeshop.chat when the user types its address. Apps
that work this way are established on the store, but Google expects apps with user content to be
moderated, so a reviewer may ask. The answer has three parts:

1. **The default server is moderated** — coffeeshop.chat, as described in this submission.
2. **Another server is the user's informed choice.** Before connecting, the app shows a
   confirmation screen naming the server's operator and stating that coffeeshop.chat cannot see or
   act on anything there. A link can never switch the server by itself.
3. **Each server has its own Terms**, shown at sign-up; the app refuses sign-up on a server whose
   Terms it cannot load. The 18+ confirmation is in the app for every server. Reports and blocks
   go to the operator of the server the user is on.

```

In `docs/00_overview/04_roadmap.md`, replace the row that begins `| Choose / Confirm screens, share link, self-hosting guide | Planned |` with:

```markdown
| Choose / Confirm screens, share link, self-hosting guide | Done (Android checked on the emulator; iOS by Jest only) | Welcome screen and Settings lead to Choose a server → Confirm the server; `coffeeshop://server/<host>` fills in the address and never switches by itself. Off the default server: no push unless the server shares the app's Firebase project, no Bean earning unless it verifies attestation, sign-up stops if its Terms cannot be loaded. Guide: `docs/03_hosting/08_run_your_own_server.md`. Checked against two local servers on the Android emulator; **not yet seen:** iOS on a device or simulator, a release build against a real https server, push on a non-default server. Follow-ups: the next two longevity steps (an identity that lives on the device; servers passing messages to each other) are separate specs. |
```

- [ ] **Step 7: Full verification**

```bash
(cd mobile && npx tsc --noEmit && npm run lint && npx jest 2>&1 | grep -E "^FAIL|^Tests:|^Test Suites:" | sort -u)
npm run check && npm run lint && npm run build && npm test
```

Expected: `tsc` prints nothing; both lints exit 0; mobile Jest prints exactly

```
FAIL __tests__/App.test.tsx
Test Suites: 1 failed, 45 passed, 46 total
Tests:       358 passed, 358 total
```

and the root commands exit 0.

Run the mobile suite twice more (`cd mobile && npx jest 2>&1 | grep -E "^FAIL|^Tests:"`): the output must be the same each time. A second failing suite that changes from run to run means a test file renders a screen without unmounting it.

- [ ] **Step 8: Commit**

```bash
git add docs/03_hosting/08_run_your_own_server.md docs/main.md README.md mobile/README.md CLAUDE.md docs/01_development/05_mobile_app.md docs/01_development/02_repo_structure.md docs/01_development/09_play_store_release.md docs/00_overview/04_roadmap.md
git commit -m "docs: run-your-own-server guide; choose-a-server knowledge base and on-device checklist"
```

---

## Left open (for the founder; nothing here is decided by this plan)

The design canvas could not be opened while this plan was written. These were built from the spec's words and need a look against artboards 1–5:

1. **All wording that the spec does not fix**: the intro line on Choose a server, the three check errors, the "too new" text, the field labels on Confirm (`name`, `address`, `run by`, `contact`, `who can join`), "Not stated", the five "what works here" lines, and the warning sentence. They are all in `mobile/src/utils/serverCopy.ts` (plus two strings in the screens), so a change is a one-file edit with its test.
2. **Layout of the server line on the welcome screen** — text and a text button side by side, centred, under the card.
3. **How "what works / does not work" is drawn** — a check or cross icon per line, in the `success` and `onSurfaceVariant` colours.
4. **Where the Server section sits in Settings** — between Notifications and About.
5. **The welcome screen's title** stays "CoffeeShop.Chat" on every server; only the line under the card names the server.
6. **The join screen's code-only intro** still reads "CoffeeShop is invite-only during the beta…" on every server (`utils/joinPolicy.ts#joinIntro`).

## Release note

Deploy Plan 1 to the official server first: this build checks `GET /api/server-info` for any address a person types, including the official one. Then cut a test build as usual (bump `versionCode` / `versionName` in `mobile/android/app/build.gradle`, `./gradlew assembleRelease`, GitHub pre-release). In a release build only `https://` servers can be chosen, so trying a second server in the field needs one that is really deployed.
