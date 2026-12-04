# Joining Rules — Plan 3 of 3: Mobile Sign-up

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the mobile sign-up honour the server's joining rule: code (today), nearby, or either.

**Architecture:** Three small units. `utils/joinPolicy.ts` is pure (parsing, copy) and has no native imports, so screens can use it under Jest. `services/joinApi.ts` is the network layer, fail-closed like `inviteApi`. `services/deviceLocation.ts` is one promise-based "give me a position" function. `InviteScreen` renders by rule and hands a pass (code or proof coordinates) to `Landing`, which already threads its data to account creation.

**Tech Stack:** React Native, react-native-paper, React Navigation, `react-native-geolocation-service`, `react-native-permissions`, Jest + `react-test-renderer`.

**Spec:** `docs/superpowers/specs/2026-12-01-joining-rules-design.md` §5, §6
**Requires:** Plan 1 (`2026-12-01-joining-rules-1-server.md`) merged.
**Screens:** canvas artboards A (nearby or code) and B (too far): https://claude.ai/artifact/7WGrk4CqkADvayW1VPLY6k

## Global Constraints

- Work in `mobile/`. All paths below are relative to the repo root.
- Rule values, verbatim: `open`, `code`, `nearby`, `nearby_or_code`.
- **Fail closed:** if the rule cannot be loaded, behave as `code`.
- Radius display: metres below 1 km (`500 m`), kilometres with one decimal from 1 km (`1.0 km`).
- Colours only through `useAppTheme()`; no hex in screens. Reuse `Eyebrow` and `WarnCallout`.
- Inline field errors stay in the `error` colour; "come back later / not here" states use `WarnCallout`.
- `@shared/*` is **types only** at runtime in mobile (`mobile/babel.config.js` maps it to `mobile/src/types`). Use `import type` for anything from `@shared/schema`; do not add a runtime value import.
- Mobile type errors are load-bearing: `npx tsc --noEmit` must stay at 0 errors.
- The join-proof position uses `maximumAge: 0` (a fresh fix). `LocationSelector` is **not** refactored in this plan: its GPS path is interleaved with mode-switch guards pinned by `LocationSelector.test.tsx`. New code uses `getDevicePosition`; migrating `LocationSelector` to it is a separate change.
- Before any emulator test: check the installed build and the server target —
  `adb shell dumpsys package com.coffeeshopmobile | grep -E "versionName|lastUpdateTime"` and `mobile/src/config/devServer.ts` (`USE_PRODUCTION_SERVER`).
- Branch: `feat/joining-rules-mobile` from `main` (after Plan 1 is merged). Commit after every task. Do not push or open a PR unless the founder asks.

## File Structure

| File | Responsibility |
|---|---|
| `mobile/src/utils/joinPolicy.ts` (create) | pure: fail-closed parsing, rule helpers, radius format, all join copy |
| `mobile/src/services/joinApi.ts` (create) | `policy`, `policyCached`, `clearPolicyCache`, `checkNearby` |
| `mobile/src/services/deviceLocation.ts` (create) | `getDevicePosition()` — permission + one fix |
| `mobile/src/services/apiClient.ts` (modify) | `/api/join/check` is CSRF-exempt (no session exists yet) |
| `mobile/src/screens/auth/InviteScreen.tsx` (modify) | renders by rule; nearby check |
| `mobile/src/screens/auth/OnboardingScreen.tsx` (modify) | welcome eyebrow / note by rule |
| `mobile/src/screens/auth/LandingContainer.tsx` (modify) | carries the pass into `userData` |
| `mobile/src/services/authApi.ts` (modify) | sends `joinLatitude` / `joinLongitude` |
| `mobile/src/screens/onboarding/LocationScreen.tsx` (modify) | recovers from a join refusal |

---

### Task 1: Pure helpers and the network layer

**Files:**
- Create: `mobile/src/utils/joinPolicy.ts`, `mobile/src/utils/joinPolicy.test.ts`
- Create: `mobile/src/services/joinApi.ts`, `mobile/src/services/joinApi.test.ts`
- Modify: `mobile/src/services/apiClient.ts` (`csrfExemptEndpoints`, ~line 164)

**Interfaces:**
- Consumes (HTTP, Plan 1): `GET /api/join/policy` → `{ rule, venueName, radiusMeters }`; `POST /api/join/check` `{ latitude, longitude }` → `{ nearby }`, `429` when rate-limited.
- Produces, from `@utils/joinPolicy`:
  - `FAIL_CLOSED_POLICY`, `parsePublicJoinPolicy(data: unknown): PublicJoinPolicy`
  - `usesLocation(rule)`, `usesCode(rule)`, `formatRadius(meters)`
  - `joinTitle(policy)`, `joinIntro(policy)`, `nearbyHelp(policy)`, `tooFarMessage(policy)`, `welcomeNote(policy): string | null`
  - `type JoinLocationProblem = 'denied' | 'unavailable' | 'rate_limited' | 'network'`, `locationProblemMessage(problem, policy)`
  - `isJoinRefused(errorMessage: string | undefined): boolean`
- Produces, from `@services/joinApi`: `joinApi.policy()`, `joinApi.policyCached()`, `joinApi.clearPolicyCache()`, `joinApi.checkNearby(latitude, longitude): Promise<boolean>`, `class JoinCheckRateLimitError`.

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull --ff-only origin main && git checkout -b feat/joining-rules-mobile
```

- [ ] **Step 2: Write the failing tests for the pure module**

Create `mobile/src/utils/joinPolicy.test.ts`:

```ts
import {
  FAIL_CLOSED_POLICY,
  parsePublicJoinPolicy,
  usesLocation,
  usesCode,
  formatRadius,
  joinTitle,
  joinIntro,
  nearbyHelp,
  tooFarMessage,
  welcomeNote,
  locationProblemMessage,
  isJoinRefused,
} from './joinPolicy';

const cafe = (rule: 'nearby' | 'nearby_or_code') => ({rule, venueName: 'Riverside Café', radiusMeters: 500});
const codeOnly = {rule: 'code' as const, venueName: null, radiusMeters: null};
const open = {rule: 'open' as const, venueName: null, radiusMeters: null};

describe('parsePublicJoinPolicy', () => {
  it('passes a well-formed policy through', () => {
    expect(parsePublicJoinPolicy({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500, extra: 1})).toEqual(cafe('nearby'));
    expect(parsePublicJoinPolicy({rule: 'open', venueName: null, radiusMeters: null})).toEqual(open);
  });
  it('FAILS CLOSED to "code" on anything unexpected', () => {
    for (const bad of [null, undefined, 'open', {}, {rule: 'both'}, {rule: 1}]) {
      expect(parsePublicJoinPolicy(bad)).toEqual(FAIL_CLOSED_POLICY);
    }
    expect(FAIL_CLOSED_POLICY.rule).toBe('code');
  });
  it('fails closed when a nearby rule arrives without its venue', () => {
    expect(parsePublicJoinPolicy({rule: 'nearby', venueName: null, radiusMeters: null})).toEqual(FAIL_CLOSED_POLICY);
    expect(parsePublicJoinPolicy({rule: 'nearby_or_code', venueName: 'X', radiusMeters: '500'})).toEqual(FAIL_CLOSED_POLICY);
  });
});

describe('helpers', () => {
  it('classify rules', () => {
    const all = ['open', 'code', 'nearby', 'nearby_or_code'] as const;
    expect(all.filter(usesLocation)).toEqual(['nearby', 'nearby_or_code']);
    expect(all.filter(usesCode)).toEqual(['code', 'nearby_or_code']);
  });
  it('formatRadius: metres below 1 km, one-decimal kilometres from 1 km', () => {
    expect(formatRadius(200)).toBe('200 m');
    expect(formatRadius(999)).toBe('999 m');
    expect(formatRadius(1000)).toBe('1.0 km');
    expect(formatRadius(2500)).toBe('2.5 km');
  });
});

describe('copy', () => {
  it('title and intro per rule', () => {
    expect(joinTitle(codeOnly)).toBe("You're invited");
    expect(joinTitle(cafe('nearby'))).toBe('Join Riverside Café');
    expect(joinIntro(codeOnly)).toBe('CoffeeShop is invite-only during the beta. Enter the code you were given to continue.');
    expect(joinIntro(cafe('nearby'))).toBe('This server is for people at Riverside Café. If you are there now, you can join straight away.');
    expect(joinIntro(cafe('nearby_or_code'))).toBe(
      'This server is for people at Riverside Café. If you are there now, you can join straight away. Otherwise you need an invitation code.',
    );
  });
  it('nearbyHelp names the distance and the venue', () => {
    expect(nearbyHelp(cafe('nearby'))).toBe('We check once that you are within 500 m of Riverside Café. Your exact position is not kept.');
  });
  it('tooFarMessage mentions a code only when a code can be used', () => {
    expect(tooFarMessage(cafe('nearby_or_code'))).toBe(
      'You need to be within 500 m of Riverside Café to join without a code. Try again when you are there.',
    );
    expect(tooFarMessage(cafe('nearby'))).toBe('You need to be within 500 m of Riverside Café to join. Try again when you are there.');
  });
  it('welcomeNote per rule', () => {
    expect(welcomeNote(open)).toBeNull();
    expect(welcomeNote(codeOnly)).toBe("The beta is invitation-only — you'll enter your code next, or you can request one.");
    expect(welcomeNote(cafe('nearby'))).toBe('Join when you are at Riverside Café.');
    expect(welcomeNote(cafe('nearby_or_code'))).toBe('Join when you are at Riverside Café, or with a code.');
  });
  it('locationProblemMessage per problem and rule', () => {
    expect(locationProblemMessage('denied', cafe('nearby_or_code'))).toBe(
      "The app needs your location once to check you're nearby. Allow it in Settings, or enter a code.",
    );
    expect(locationProblemMessage('denied', cafe('nearby'))).toBe(
      "The app needs your location once to check you're nearby. Allow it in Settings and try again.",
    );
    expect(locationProblemMessage('unavailable', cafe('nearby'))).toBe("Couldn't get your location. Step outside or try again.");
    expect(locationProblemMessage('rate_limited', cafe('nearby'))).toBe('Too many attempts. Wait a minute and try again.');
    expect(locationProblemMessage('network', cafe('nearby'))).toBe("Couldn't check your location. Please try again.");
  });
});

describe('isJoinRefused', () => {
  it('recognises the three server refusals as apiClient reports them', () => {
    expect(isJoinRefused('403: A valid invite code is required.')).toBe(true);
    expect(isJoinRefused('403: You need to be near the venue to join this server.')).toBe(true);
    expect(isJoinRefused('403: You need to be near the venue or have a valid invite code to join this server.')).toBe(true);
  });
  it('ignores everything else', () => {
    expect(isJoinRefused('409: Username already taken')).toBe(false);
    expect(isJoinRefused('403: Forbidden')).toBe(false);
    expect(isJoinRefused(undefined)).toBe(false);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `cd mobile && npx jest src/utils/joinPolicy.test.ts`
Expected: FAIL — cannot find module `./joinPolicy`.

- [ ] **Step 4: Write the pure module**

Create `mobile/src/utils/joinPolicy.ts`:

```ts
// Joining rule — pure helpers (no native or network imports, so screens can use
// them under Jest). Types only from @shared/schema: at runtime @shared maps to
// mobile/src/types, so the rule list is repeated here.
import type {JoinRule, PublicJoinPolicy} from '@shared/schema';

const RULES: readonly JoinRule[] = ['open', 'code', 'nearby', 'nearby_or_code'];

/** Used whenever the rule cannot be loaded or makes no sense: require a code. */
export const FAIL_CLOSED_POLICY: PublicJoinPolicy = {rule: 'code', venueName: null, radiusMeters: null};

export const usesLocation = (rule: JoinRule): boolean => rule === 'nearby' || rule === 'nearby_or_code';
export const usesCode = (rule: JoinRule): boolean => rule === 'code' || rule === 'nearby_or_code';

export function parsePublicJoinPolicy(data: unknown): PublicJoinPolicy {
  if (!data || typeof data !== 'object') {
    return FAIL_CLOSED_POLICY;
  }
  const d = data as Record<string, unknown>;
  const rule = RULES.find(r => r === d.rule);
  if (!rule) {
    return FAIL_CLOSED_POLICY;
  }
  if (!usesLocation(rule)) {
    return {rule, venueName: null, radiusMeters: null};
  }
  if (typeof d.venueName !== 'string' || !d.venueName || typeof d.radiusMeters !== 'number') {
    return FAIL_CLOSED_POLICY;
  }
  return {rule, venueName: d.venueName, radiusMeters: d.radiusMeters};
}

export function formatRadius(meters: number): string {
  return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

const venueOf = (policy: PublicJoinPolicy) => policy.venueName ?? 'the venue';
const radiusOf = (policy: PublicJoinPolicy) => formatRadius(policy.radiusMeters ?? 0);

export function joinTitle(policy: PublicJoinPolicy): string {
  return usesLocation(policy.rule) ? `Join ${venueOf(policy)}` : "You're invited";
}

export function joinIntro(policy: PublicJoinPolicy): string {
  if (!usesLocation(policy.rule)) {
    return 'CoffeeShop is invite-only during the beta. Enter the code you were given to continue.';
  }
  const base = `This server is for people at ${venueOf(policy)}. If you are there now, you can join straight away.`;
  return usesCode(policy.rule) ? `${base} Otherwise you need an invitation code.` : base;
}

export function nearbyHelp(policy: PublicJoinPolicy): string {
  return `We check once that you are within ${radiusOf(policy)} of ${venueOf(policy)}. Your exact position is not kept.`;
}

export function tooFarMessage(policy: PublicJoinPolicy): string {
  const how = usesCode(policy.rule) ? 'to join without a code' : 'to join';
  return `You need to be within ${radiusOf(policy)} of ${venueOf(policy)} ${how}. Try again when you are there.`;
}

/** One line under the welcome screen's sign-up button; null when sign-up is open. */
export function welcomeNote(policy: PublicJoinPolicy): string | null {
  switch (policy.rule) {
    case 'open':
      return null;
    case 'code':
      return "The beta is invitation-only — you'll enter your code next, or you can request one.";
    case 'nearby':
      return `Join when you are at ${venueOf(policy)}.`;
    case 'nearby_or_code':
      return `Join when you are at ${venueOf(policy)}, or with a code.`;
  }
}

export type JoinLocationProblem = 'denied' | 'unavailable' | 'rate_limited' | 'network';

export function locationProblemMessage(problem: JoinLocationProblem, policy: PublicJoinPolicy): string {
  switch (problem) {
    case 'denied':
      return usesCode(policy.rule)
        ? "The app needs your location once to check you're nearby. Allow it in Settings, or enter a code."
        : "The app needs your location once to check you're nearby. Allow it in Settings and try again.";
    case 'unavailable':
      return "Couldn't get your location. Step outside or try again.";
    case 'rate_limited':
      return 'Too many attempts. Wait a minute and try again.';
    case 'network':
      return "Couldn't check your location. Please try again.";
  }
}

/** apiClient reports failures as "<status>: <message>". True for the three joining refusals. */
export function isJoinRefused(errorMessage: string | undefined): boolean {
  if (!errorMessage || !errorMessage.startsWith('403')) {
    return false;
  }
  const m = errorMessage.toLowerCase();
  return m.includes('invite code') || m.includes('near the venue');
}
```

Run: `cd mobile && npx jest src/utils/joinPolicy.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing tests for the network layer**

Create `mobile/src/services/joinApi.test.ts`:

```ts
const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('./apiClient', () => ({
  apiClient: {
    get: (...a: any[]) => mockGet(...a),
    post: (...a: any[]) => mockPost(...a),
  },
}));

import {joinApi, JoinCheckRateLimitError} from './joinApi';

const cafe = {rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500};

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  joinApi.clearPolicyCache();
});

describe('joinApi.policy', () => {
  it('returns the server policy', async () => {
    mockGet.mockResolvedValue(cafe);
    expect(await joinApi.policy()).toEqual(cafe);
    expect(mockGet).toHaveBeenCalledWith('/api/join/policy');
  });
  it('FAILS CLOSED: any error means a code is required', async () => {
    mockGet.mockRejectedValue(new Error('network down'));
    expect((await joinApi.policy()).rule).toBe('code');
  });
  it('fails closed on a malformed body too', async () => {
    mockGet.mockResolvedValue({});
    expect((await joinApi.policy()).rule).toBe('code');
  });
});

describe('joinApi.policyCached', () => {
  it('fetches once per app run, until the cache is cleared', async () => {
    mockGet.mockResolvedValue(cafe);
    await joinApi.policyCached();
    await joinApi.policyCached();
    expect(mockGet).toHaveBeenCalledTimes(1);
    joinApi.clearPolicyCache();
    await joinApi.policyCached();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});

describe('joinApi.checkNearby', () => {
  it('POSTs the position and returns the yes/no', async () => {
    mockPost.mockResolvedValue({nearby: true});
    expect(await joinApi.checkNearby(23.81, 90.41)).toBe(true);
    expect(mockPost).toHaveBeenCalledWith('/api/join/check', {latitude: 23.81, longitude: 90.41});
    mockPost.mockResolvedValue({nearby: false});
    expect(await joinApi.checkNearby(0, 0)).toBe(false);
    mockPost.mockResolvedValue({});
    expect(await joinApi.checkNearby(0, 0)).toBe(false);
  });
  it('surfaces 429 as JoinCheckRateLimitError and propagates other errors', async () => {
    mockPost.mockRejectedValue(new Error('429: Too many attempts. Please slow down.'));
    await expect(joinApi.checkNearby(0, 0)).rejects.toBeInstanceOf(JoinCheckRateLimitError);
    mockPost.mockRejectedValue(new Error('500: boom'));
    await expect(joinApi.checkNearby(0, 0)).rejects.toThrow('500: boom');
  });
});
```

Run: `cd mobile && npx jest src/services/joinApi.test.ts`
Expected: FAIL — cannot find module `./joinApi`.

- [ ] **Step 6: Write the network layer**

Create `mobile/src/services/joinApi.ts`:

```ts
import {apiClient} from './apiClient';
import type {PublicJoinPolicy} from '@shared/schema';
import {FAIL_CLOSED_POLICY, parsePublicJoinPolicy} from '../utils/joinPolicy';

/** Thrown when POST /api/join/check is rate-limited (10/minute/IP). */
export class JoinCheckRateLimitError extends Error {
  constructor() {
    super('Too many attempts. Wait a minute and try again.');
    this.name = 'JoinCheckRateLimitError';
  }
}

/**
 * The server's joining rule. FAIL-CLOSED: any error (network, malformed body)
 * reports "code required" — sign-up must never silently open because the rule
 * was unreadable. Enforcement is server-side at account creation regardless.
 */
async function policy(): Promise<PublicJoinPolicy> {
  try {
    return parsePublicJoinPolicy(await apiClient.get<unknown>('/api/join/policy'));
  } catch {
    return FAIL_CLOSED_POLICY;
  }
}

let policyPromise: Promise<PublicJoinPolicy> | null = null;

/** One fetch per app run, shared by the welcome screen and InviteScreen. */
async function policyCached(): Promise<PublicJoinPolicy> {
  if (!policyPromise) {
    policyPromise = policy();
  }
  return policyPromise;
}

/** Drop the cached rule (tests; and any future switch to a different server). */
function clearPolicyCache(): void {
  policyPromise = null;
}

/**
 * UX pre-check: is this position inside the venue radius? The server answers
 * yes/no only. Sign-up re-checks. 429 → JoinCheckRateLimitError; other errors propagate.
 */
async function checkNearby(latitude: number, longitude: number): Promise<boolean> {
  try {
    const res = await apiClient.post<{nearby?: boolean}>('/api/join/check', {latitude, longitude});
    return res?.nearby === true;
  } catch (error: any) {
    if (String(error?.message ?? '').startsWith('429')) {
      throw new JoinCheckRateLimitError();
    }
    throw error;
  }
}

export const joinApi = {policy, policyCached, clearPolicyCache, checkNearby};
```

- [ ] **Step 7: Exempt the pre-check from CSRF**

In `mobile/src/services/apiClient.ts`, in the `csrfExemptEndpoints` array, add after `'/api/invite/request',`:

```ts
      '/api/join/check',
```

(The check runs before any account or session exists, exactly like `/api/invite/validate`.)

- [ ] **Step 8: Run tests and type-check**

Run: `cd mobile && npx jest src/services/joinApi.test.ts src/utils/joinPolicy.test.ts src/services/apiClient.test.ts && npx tsc --noEmit`
Expected: PASS; `tsc` prints nothing.

- [ ] **Step 9: Commit**

```bash
git add mobile/src/utils/joinPolicy.ts mobile/src/utils/joinPolicy.test.ts mobile/src/services/joinApi.ts mobile/src/services/joinApi.test.ts mobile/src/services/apiClient.ts
git commit -m "feat(mobile): join policy helpers and joinApi (fail-closed)"
```

---

### Task 2: `getDevicePosition`

**Files:**
- Create: `mobile/src/services/deviceLocation.ts`, `mobile/src/services/deviceLocation.test.ts`

**Interfaces:**
- Produces: `getDevicePosition(options?: { maximumAge?: number }): Promise<{ latitude: number; longitude: number }>`; `class DeviceLocationError extends Error { problem: 'denied' | 'unavailable' }`.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/services/deviceLocation.test.ts`:

```ts
jest.mock('react-native-geolocation-service', () => ({getCurrentPosition: jest.fn()}));
jest.mock('react-native-permissions', () => ({
  request: jest.fn(),
  PERMISSIONS: {ANDROID: {ACCESS_FINE_LOCATION: 'android-fine'}, IOS: {LOCATION_WHEN_IN_USE: 'ios-when-in-use'}},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked'},
}));

import {Platform} from 'react-native';
import {getDevicePosition, DeviceLocationError} from './deviceLocation';

const permissions = () => require('react-native-permissions');
const geo = () => require('react-native-geolocation-service');

beforeEach(() => {
  permissions().request.mockReset();
  geo().getCurrentPosition.mockReset();
});

const fixAt = (latitude: number, longitude: number) =>
  geo().getCurrentPosition.mockImplementation((ok: Function) => ok({coords: {latitude, longitude}}));

describe('getDevicePosition', () => {
  it('asks for the platform permission and resolves one fix', async () => {
    permissions().request.mockResolvedValue('granted');
    fixAt(23.81, 90.41);
    await expect(getDevicePosition()).resolves.toEqual({latitude: 23.81, longitude: 90.41});
    const expected = Platform.OS === 'ios' ? 'ios-when-in-use' : 'android-fine';
    expect(permissions().request).toHaveBeenCalledWith(expected);
  });

  it('defaults to a FRESH fix (maximumAge 0) and passes an override through', async () => {
    permissions().request.mockResolvedValue('granted');
    fixAt(1, 2);
    await getDevicePosition();
    expect(geo().getCurrentPosition.mock.calls[0][2]).toEqual({enableHighAccuracy: true, timeout: 15000, maximumAge: 0});
    await getDevicePosition({maximumAge: 10000});
    expect(geo().getCurrentPosition.mock.calls[1][2].maximumAge).toBe(10000);
  });

  it('rejects "denied" when permission is not granted, without asking for a fix', async () => {
    for (const result of ['denied', 'blocked']) {
      permissions().request.mockResolvedValue(result);
      await expect(getDevicePosition()).rejects.toMatchObject({name: 'DeviceLocationError', problem: 'denied'});
    }
    expect(geo().getCurrentPosition).not.toHaveBeenCalled();
  });

  it('rejects "unavailable" when the fix fails or the permission request throws', async () => {
    permissions().request.mockResolvedValue('granted');
    geo().getCurrentPosition.mockImplementation((_ok: Function, fail: Function) => fail({code: 3}));
    await expect(getDevicePosition()).rejects.toBeInstanceOf(DeviceLocationError);
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'unavailable'});
    permissions().request.mockRejectedValue(new Error('native boom'));
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'unavailable'});
  });
});
```

Run: `cd mobile && npx jest src/services/deviceLocation.test.ts`
Expected: FAIL — cannot find module `./deviceLocation`.

- [ ] **Step 2: Write the module**

Create `mobile/src/services/deviceLocation.ts`:

```ts
import {Platform} from 'react-native';
import Geolocation from 'react-native-geolocation-service';
import {request, PERMISSIONS, RESULTS} from 'react-native-permissions';

export type DeviceLocationProblem = 'denied' | 'unavailable';

export class DeviceLocationError extends Error {
  problem: DeviceLocationProblem;
  constructor(problem: DeviceLocationProblem) {
    super(problem);
    this.name = 'DeviceLocationError';
    this.problem = problem;
  }
}

/**
 * Ask for location permission and resolve ONE position fix. No alerts, no UI
 * state — callers decide what to show. Rejects with DeviceLocationError:
 * 'denied' (permission not granted) or 'unavailable' (no fix / native failure).
 * Defaults to a fresh fix (maximumAge 0): proof of presence must not be a cached one.
 */
export async function getDevicePosition(
  options: {maximumAge?: number} = {},
): Promise<{latitude: number; longitude: number}> {
  const permission =
    Platform.OS === 'ios' ? PERMISSIONS.IOS.LOCATION_WHEN_IN_USE : PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION;

  let result: string;
  try {
    result = await request(permission);
  } catch {
    throw new DeviceLocationError('unavailable');
  }
  if (result !== RESULTS.GRANTED) {
    throw new DeviceLocationError('denied');
  }

  return new Promise((resolve, reject) => {
    Geolocation.getCurrentPosition(
      position => resolve({latitude: position.coords.latitude, longitude: position.coords.longitude}),
      () => reject(new DeviceLocationError('unavailable')),
      {enableHighAccuracy: true, timeout: 15000, maximumAge: options.maximumAge ?? 0},
    );
  });
}
```

- [ ] **Step 3: Run tests and type-check**

Run: `cd mobile && npx jest src/services/deviceLocation.test.ts && npx tsc --noEmit`
Expected: PASS (4 tests); `tsc` prints nothing.

- [ ] **Step 4: Commit**

```bash
git add mobile/src/services/deviceLocation.ts mobile/src/services/deviceLocation.test.ts
git commit -m "feat(mobile): getDevicePosition — permission + one fresh fix, no UI"
```

---

### Task 3: `InviteScreen` renders by rule

**Files:**
- Modify: `mobile/src/screens/auth/InviteScreen.tsx`
- Create: `mobile/src/screens/auth/InviteScreen.test.tsx`

**Interfaces:**
- Consumes: `joinApi.policyCached`, `joinApi.checkNearby`, `JoinCheckRateLimitError` (Task 1); `getDevicePosition`, `DeviceLocationError` (Task 2); the copy helpers from `@utils/joinPolicy`.
- Produces (navigation): `navigation.navigate('Landing', { inviteCode })` (unchanged) or `navigation.navigate('Landing', { joinLatitude, joinLongitude })`; `navigation.replace('Landing', {})` when the rule is `open`.
- testIDs: `button-check-location`, `callout-nearby`, existing `input-invite-code`, `button-validate-code`.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/screens/auth/InviteScreen.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockPolicyCached = jest.fn();
const mockCheckNearby = jest.fn();
const mockGetDevicePosition = jest.fn();
const mockNavigation = {navigate: jest.fn(), replace: jest.fn()};

jest.mock('@services/joinApi', () => {
  class JoinCheckRateLimitError extends Error {}
  return {
    JoinCheckRateLimitError,
    joinApi: {
      policyCached: (...a: unknown[]) => mockPolicyCached(...a),
      checkNearby: (...a: unknown[]) => mockCheckNearby(...a),
    },
  };
});
jest.mock('@services/deviceLocation', () => {
  class DeviceLocationError extends Error {
    problem: string;
    constructor(problem: string) {
      super(problem);
      this.problem = problem;
    }
  }
  return {DeviceLocationError, getDevicePosition: (...a: unknown[]) => mockGetDevicePosition(...a)};
});
jest.mock('@services/inviteApi', () => ({
  InviteRequestRateLimitError: class extends Error {},
  inviteApi: {validate: jest.fn(), request: jest.fn()},
}));
jest.mock('@react-navigation/native', () => ({useNavigation: () => mockNavigation}));

import {InviteScreen} from './InviteScreen';

const cafe = (rule: 'nearby' | 'nearby_or_code') => ({rule, venueName: 'Riverside Café', radiusMeters: 500});

const mount = async (policy: object) => {
  mockPolicyCached.mockResolvedValue(policy);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <InviteScreen />
      </PaperProvider>,
    );
  });
  return tree;
};
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID).length > 0;
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

beforeEach(() => {
  mockPolicyCached.mockReset();
  mockCheckNearby.mockReset();
  mockGetDevicePosition.mockReset();
  mockNavigation.navigate.mockReset();
  mockNavigation.replace.mockReset();
});

describe('InviteScreen — what each rule shows', () => {
  it('open: replaces itself with Landing', async () => {
    await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(mockNavigation.replace).toHaveBeenCalledWith('Landing', {});
  });
  it('code: only the code entry (today’s screen)', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    expect(has(tree, 'input-invite-code')).toBe(true);
    expect(has(tree, 'button-check-location')).toBe(false);
    expect(text(tree)).toContain("You're invited");
  });
  it('nearby: only the location check', async () => {
    const tree = await mount(cafe('nearby'));
    expect(has(tree, 'button-check-location')).toBe(true);
    expect(has(tree, 'input-invite-code')).toBe(false);
    expect(text(tree)).toContain('Join Riverside Café');
  });
  it('nearby_or_code: both', async () => {
    const tree = await mount(cafe('nearby_or_code'));
    expect(has(tree, 'button-check-location')).toBe(true);
    expect(has(tree, 'input-invite-code')).toBe(true);
  });
});

describe('InviteScreen — the location check', () => {
  it('inside the radius: goes to Landing carrying the proof position', async () => {
    const tree = await mount(cafe('nearby'));
    mockGetDevicePosition.mockResolvedValue({latitude: 23.8133, longitude: 90.4125});
    mockCheckNearby.mockResolvedValue(true);
    await press(tree, 'button-check-location');
    expect(mockGetDevicePosition).toHaveBeenCalledWith({maximumAge: 0});
    expect(mockCheckNearby).toHaveBeenCalledWith(23.8133, 90.4125);
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Landing', {joinLatitude: 23.8133, joinLongitude: 90.4125});
  });
  it('outside the radius: stays, explains, and does not navigate', async () => {
    const tree = await mount(cafe('nearby_or_code'));
    mockGetDevicePosition.mockResolvedValue({latitude: 0, longitude: 0});
    mockCheckNearby.mockResolvedValue(false);
    await press(tree, 'button-check-location');
    expect(has(tree, 'callout-nearby')).toBe(true);
    expect(text(tree)).toContain('You need to be within 500 m of Riverside Café to join without a code.');
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });
  it('permission refused: says so and never calls the server', async () => {
    const tree = await mount(cafe('nearby'));
    const {DeviceLocationError} = require('@services/deviceLocation');
    mockGetDevicePosition.mockRejectedValue(new DeviceLocationError('denied'));
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain('Allow it in Settings and try again.');
    expect(mockCheckNearby).not.toHaveBeenCalled();
  });
  it('rate-limited and network failures get their own messages', async () => {
    const tree = await mount(cafe('nearby'));
    const {JoinCheckRateLimitError} = require('@services/joinApi');
    mockGetDevicePosition.mockResolvedValue({latitude: 1, longitude: 2});
    mockCheckNearby.mockRejectedValue(new JoinCheckRateLimitError());
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain('Too many attempts. Wait a minute and try again.');
    mockCheckNearby.mockRejectedValue(new Error('500: boom'));
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain("Couldn't check your location. Please try again.");
  });
});
```

Run: `cd mobile && npx jest src/screens/auth/InviteScreen.test.tsx`
Expected: FAIL — the screen still calls `inviteApi.requiredCached` and has no `button-check-location`.

- [ ] **Step 2: Update the imports and state**

In `mobile/src/screens/auth/InviteScreen.tsx`, add after the `import {WarnCallout} ...` line:

```tsx
import type {PublicJoinPolicy} from '@shared/schema';
import {joinApi, JoinCheckRateLimitError} from '@services/joinApi';
import {getDevicePosition, DeviceLocationError} from '@services/deviceLocation';
import {
  joinIntro,
  joinTitle,
  locationProblemMessage,
  nearbyHelp,
  tooFarMessage,
  usesCode,
  usesLocation,
} from '@utils/joinPolicy';
```

Replace the doc comment above `export function InviteScreen()` with:

```tsx
/**
 * Join gate, first screen of the signup flow (mirrors the web JoinGate). Renders
 * by the server's joining rule: a code entry, an "I'm here" location check, or
 * both. Fail-closed: joinApi.policyCached() reports "code" on any error. When
 * the rule is "open" it replaces itself with Landing.
 */
```

Replace:

```tsx
  const [checkingGate, setCheckingGate] = useState(true);
```

with:

```tsx
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);

  // "I'm here" state
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [nearbyMessage, setNearbyMessage] = useState('');
```

- [ ] **Step 3: Load the rule and add the location check**

Replace the whole `useEffect` (the one calling `inviteApi.requiredCached()`) with:

```tsx
  useEffect(() => {
    let cancelled = false;
    joinApi.policyCached().then(p => {
      if (cancelled) {
        return;
      }
      if (p.rule === 'open') {
        // Open sign-up -> this screen has no job; replace so back doesn't return here.
        // @ts-ignore - navigation types
        navigation.replace('Landing', {});
      } else {
        setPolicy(p);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [navigation]);

  const checkLocation = async () => {
    if (!policy || checkingLocation) {
      return;
    }
    setNearbyMessage('');
    setCheckingLocation(true);
    try {
      // A fresh fix: proof of presence must not be a cached position.
      const position = await getDevicePosition({maximumAge: 0});
      const nearby = await joinApi.checkNearby(position.latitude, position.longitude);
      if (nearby) {
        // The position rides along to account creation as proof only — the
        // server never stores it and the profile location is chosen separately.
        // @ts-ignore - navigation types
        navigation.navigate('Landing', {joinLatitude: position.latitude, joinLongitude: position.longitude});
      } else {
        setNearbyMessage(tooFarMessage(policy));
      }
    } catch (error) {
      if (error instanceof DeviceLocationError) {
        setNearbyMessage(locationProblemMessage(error.problem === 'denied' ? 'denied' : 'unavailable', policy));
      } else if (error instanceof JoinCheckRateLimitError) {
        setNearbyMessage(locationProblemMessage('rate_limited', policy));
      } else {
        setNearbyMessage(locationProblemMessage('network', policy));
      }
    } finally {
      setCheckingLocation(false);
    }
  };
```

Replace `if (checkingGate) {` with `if (!policy) {`.

Directly after the closing `}` of that `if (!policy) { ... }` block (before the main `return (`), add:

```tsx
  const showNearby = usesLocation(policy.rule);
  const showCode = usesCode(policy.rule);
```

- [ ] **Step 4: Render by rule**

Replace:

```tsx
          <Eyebrow>invite only</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            You're invited
          </Text>
          <Text
            variant="bodyMedium"
            style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </Text>
```

with:

```tsx
          <Eyebrow>{showNearby ? 'join' : 'invite only'}</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            {joinTitle(policy)}
          </Text>
          <Text
            variant="bodyMedium"
            style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            {joinIntro(policy)}
          </Text>

          {showNearby && (
            <View style={styles.nearbyBox}>
              <Eyebrow style={styles.fieldLabel}>i'm here</Eyebrow>
              <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
                {nearbyHelp(policy)}
              </Text>
              {!!nearbyMessage && (
                <View style={styles.nearbyCallout}>
                  <WarnCallout icon="map-marker-off" testID="callout-nearby">
                    {nearbyMessage}
                  </WarnCallout>
                </View>
              )}
              <Button
                mode="contained"
                icon="map-marker"
                onPress={checkLocation}
                disabled={checkingLocation}
                loading={checkingLocation}
                style={styles.ctaButton}
                contentStyle={styles.ctaContent}
                testID="button-check-location">
                {nearbyMessage ? 'Check again' : 'Check my location'}
              </Button>
            </View>
          )}

          {showNearby && showCode && (
            <View style={styles.divider}>
              <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
              <Text style={[styles.dividerText, {color: theme.colors.onSurfaceVariant}]}>OR</Text>
              <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
            </View>
          )}
```

Then wrap the code entry and the request-an-invitation section so they render only when a code can be used. Everything from the line

```tsx
          <Eyebrow style={styles.fieldLabel}>code</Eyebrow>
```

through the closing `)}` of the `requestDone ? ... : requesting ? ... : ( ... )` expression (the line immediately before `</Surface>`) goes inside:

```tsx
          {showCode && (
            <>
              {/* existing code entry + request-an-invitation JSX, unchanged, re-indented one level */}
            </>
          )}
```

The comment line above stands for the existing JSX you are moving; do not add it to the file and do not change that JSX.

In the same file, when both paths are shown the code button is the secondary action. Change the code `Button`'s `mode="contained"` (the one with `testID="button-validate-code"`) to:

```tsx
            mode={showNearby ? 'outlined' : 'contained'}
```

Add to `StyleSheet.create({ ... })`:

```tsx
  nearbyBox: {marginBottom: 4},
  nearbyCallout: {marginTop: 12},
  divider: {flexDirection: 'row', alignItems: 'center', marginVertical: 20},
  dividerLine: {flex: 1, height: 1},
  dividerText: {marginHorizontal: 12, fontSize: 12},
```

- [ ] **Step 5: Run the tests, type-check, lint**

Run: `cd mobile && npx jest src/screens/auth/InviteScreen.test.tsx && npx tsc --noEmit && npm run lint`
Expected: PASS (8 tests); `tsc` prints nothing; lint exits 0. `inviteApi` is still imported for `validate` / `request`; if lint reports `requiredCached` unused anywhere, that is Task 4's `OnboardingScreen` change.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/screens/auth/InviteScreen.tsx mobile/src/screens/auth/InviteScreen.test.tsx
git commit -m "feat(mobile): InviteScreen renders by joining rule; nearby location check"
```

---

### Task 4: Carry the pass to account creation; welcome screen by rule

**Files:**
- Modify: `mobile/src/screens/auth/LandingContainer.tsx`, `mobile/src/services/authApi.ts`, `mobile/src/services/authApi.test.ts`, `mobile/src/screens/onboarding/LocationScreen.tsx`, `mobile/src/screens/auth/OnboardingScreen.tsx`, `mobile/src/screens/auth/OnboardingScreen.test.tsx`

**Interfaces:**
- Consumes: route params from Task 3; `isJoinRefused`, `welcomeNote` (Task 1); `joinApi.policyCached`.
- Produces: `AnonymousSignupData.joinLatitude?`, `.joinLongitude?`; `POST /api/users/anonymous` body carries them.

- [ ] **Step 1: Write the failing tests**

Append to `mobile/src/services/authApi.test.ts` inside the `describe('authApi.createAnonymousUser', ...)` block:

```ts
  it('sends the join-proof position separately from the profile location', async () => {
    await authApi.createAnonymousUser({
      username: 'walk_in',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
      joinLatitude: 23.8133,
      joinLongitude: 90.4125,
    });
    const body = mockPost.mock.calls[0][1];
    expect(body.joinLatitude).toBe(23.8133);
    expect(body.joinLongitude).toBe(90.4125);
    expect(body.latitude).toBeUndefined();
    expect(body.longitude).toBeUndefined();
  });
```

Replace the whole of `mobile/src/screens/auth/OnboardingScreen.test.tsx` with:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {OnboardingScreen} from './OnboardingScreen';

const mockPolicyCached = jest.fn();

jest.mock('@services/joinApi', () => ({
  joinApi: {
    policyCached: (...args: unknown[]) => mockPolicyCached(...args),
  },
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn()}),
}));

const mount = async (policy: object) => {
  mockPolicyCached.mockResolvedValue(policy);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <OnboardingScreen />
      </PaperProvider>,
    );
  });
  return tree;
};
const eyebrows = (tree: renderer.ReactTestRenderer) => tree.root.findAll(n => n.props.testID === 'eyebrow-text').length;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

describe('OnboardingScreen — joining-rule signal', () => {
  beforeEach(() => {
    mockPolicyCached.mockReset();
  });

  it('code: "invite only" eyebrow and the invitation note', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    expect(eyebrows(tree)).toBeGreaterThan(0);
    expect(text(tree)).toContain('The beta is invitation-only');
  });

  it('open: no eyebrow and no note', async () => {
    const tree = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(eyebrows(tree)).toBe(0);
    expect(text(tree)).not.toContain('invitation-only');
  });

  it('nearby rules: no "invite only" eyebrow; the note names the venue', async () => {
    const nearby = await mount({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500});
    expect(eyebrows(nearby)).toBe(0);
    expect(text(nearby)).toContain('Join when you are at Riverside Café.');
    const either = await mount({rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500});
    expect(text(either)).toContain('Join when you are at Riverside Café, or with a code.');
  });
});
```

Run: `cd mobile && npx jest src/services/authApi.test.ts src/screens/auth/OnboardingScreen.test.tsx`
Expected: FAIL — `joinLatitude` is not sent; `OnboardingScreen` still imports `@services/inviteApi`.

- [ ] **Step 2: `authApi` sends the proof position**

In `mobile/src/services/authApi.ts`, add to `AnonymousSignupData` after the `inviteCode?: string;` line:

```ts
  /**
   * Proof of being at the venue (set by InviteScreen's location check when the
   * server's joining rule allows nearby). Used by the server for the join check
   * only — never stored, and independent of the profile location below.
   */
  joinLatitude?: number;
  joinLongitude?: number;
```

In the `apiClient.post` body, add after `inviteCode: data.inviteCode,`:

```ts
      joinLatitude: data.joinLatitude,
      joinLongitude: data.joinLongitude,
```

- [ ] **Step 3: `LandingContainer` carries the pass**

In `mobile/src/screens/auth/LandingContainer.tsx`, replace:

```tsx
type LandingRouteParams = {Landing: {inviteCode?: string}};
```

with:

```tsx
type LandingRouteParams = {Landing: {inviteCode?: string; joinLatitude?: number; joinLongitude?: number}};
```

Replace:

```tsx
  const inviteCode = route.params?.inviteCode;
```

with:

```tsx
  // The pass earned on InviteScreen: a validated code and/or a position inside the venue radius.
  const {inviteCode, joinLatitude, joinLongitude} = route.params ?? {};
```

Replace:

```tsx
        userData: {...userData, inviteCode},
```

with:

```tsx
        userData: {...userData, inviteCode, joinLatitude, joinLongitude},
```

- [ ] **Step 4: `LocationScreen` recovers from a join refusal**

In `mobile/src/screens/onboarding/LocationScreen.tsx`, add to the imports:

```tsx
import {isJoinRefused} from '@utils/joinPolicy';
```

Replace:

```tsx
      } else if (message.includes('403') && message.toLowerCase().includes('invite code')) {
        // Single-use codes can be claimed/revoked between validation and signup.
        Alert.alert(
          'Invite code no longer valid',
          'That invite code has already been used or revoked. Please enter a different code.',
          [{text: 'OK', onPress: () => navigation.navigate('Invite' as never)}],
        );
```

with:

```tsx
      } else if (isJoinRefused(message)) {
        // The server re-checks the joining rule at creation: a single-use code can be
        // claimed/revoked since validation, and a position can fall outside the radius.
        const usedCode = !!userData.inviteCode;
        Alert.alert(
          usedCode ? 'Invite code no longer valid' : "Couldn't confirm you can join",
          usedCode
            ? 'That invite code has already been used or revoked. Please enter a different code.'
            : "We couldn't confirm you are near the venue. Please check your location again.",
          [{text: 'OK', onPress: () => navigation.navigate('Invite' as never)}],
        );
```

`createAnonymousUser({...userData, ...})` already spreads `userData`, and the route param is typed `AnonymousSignupData` (Step 2 added the two fields to it), so `joinLatitude` / `joinLongitude` reach `authApi` with no further change here.

- [ ] **Step 5: `OnboardingScreen` signals the rule**

In `mobile/src/screens/auth/OnboardingScreen.tsx`:

Replace `import {inviteApi} from '@services/inviteApi';` with:

```tsx
import type {PublicJoinPolicy} from '@shared/schema';
import {joinApi} from '@services/joinApi';
import {welcomeNote} from '@utils/joinPolicy';
```

Replace:

```tsx
  const [gateOn, setGateOn] = useState(false);
```

with:

```tsx
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);
```

In the `useEffect`, replace:

```tsx
    inviteApi.requiredCached().then(required => {
      if (!cancelled) {
        setGateOn(required);
      }
    });
```

with:

```tsx
    joinApi.policyCached().then(p => {
      if (!cancelled) {
        setPolicy(p);
      }
    });
```

Directly before the component's `return (`, add:

```tsx
  const joinNote = policy ? welcomeNote(policy) : null;
```

Replace `{gateOn && <Eyebrow style={styles.inviteEyebrow}>invite only</Eyebrow>}` with:

```tsx
          {policy?.rule === 'code' && <Eyebrow style={styles.inviteEyebrow}>invite only</Eyebrow>}
```

Replace:

```tsx
            {gateOn && (
              <Text
                variant="bodySmall"
                style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
                The beta is invitation-only — you'll enter your code next, or you can request one.
              </Text>
            )}
```

with:

```tsx
            {!!joinNote && (
              <Text
                variant="bodySmall"
                style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
                {joinNote}
              </Text>
            )}
```

Update the comment above `handleStartBrewing` that mentions the invite gate to:

```tsx
  // The welcome screen signals the server's joining rule (eyebrow + one-line note).
  // An "open" rule is handled by InviteScreen, which skips itself.
```

Run: `grep -rn "requiredCached" mobile/src --include='*.tsx' --include='*.ts' | grep -v test`
Expected: only the definition and export in `mobile/src/services/inviteApi.ts` (kept: it is small, tested, and still the right call for a caller that only needs yes/no).

- [ ] **Step 6: Run the whole mobile suite, type-check, lint**

Run: `cd mobile && npx jest && npx tsc --noEmit && npm run lint`
Expected: all suites pass; `tsc` prints nothing; lint exits 0.

- [ ] **Step 7: Commit**

```bash
git add mobile/src/services/authApi.ts mobile/src/services/authApi.test.ts mobile/src/screens/auth/LandingContainer.tsx mobile/src/screens/onboarding/LocationScreen.tsx mobile/src/screens/auth/OnboardingScreen.tsx mobile/src/screens/auth/OnboardingScreen.test.tsx
git commit -m "feat(mobile): carry the join pass to account creation; welcome screen signals the rule"
```

---

### Task 5: On-device verification and knowledge base

**Files:**
- Modify: `mobile/README.md`, `CLAUDE.md`, `docs/01_development/05_mobile_app.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`

- [ ] **Step 1: Check the emulator build and server target**

```bash
adb shell dumpsys package com.coffeeshopmobile | grep -E "versionName|lastUpdateTime"
grep -n "USE_PRODUCTION_SERVER\|DEV_SERVER_PORT" mobile/src/config/devServer.ts
```

Set `USE_PRODUCTION_SERVER = false` in `mobile/src/config/devServer.ts` for this test only (**do not commit it**). Start the server and the app:

```bash
PORT=5001 npm run dev            # repo root
cd mobile && npm run start       # Metro
cd mobile && npm run android     # debug build → loads JS from Metro
```

If the emulator shows a black screen or `adb` hangs, see the emulator notes in `mobile/README.md` (cold-restart the emulator; `adb reverse tcp:8081 tcp:8081`).

- [ ] **Step 2: Verify each rule on the emulator**

Set the rule in the web admin panel (Joining tab, from Plan 2) at `http://localhost:5001`. Use a venue at latitude `23.8103`, longitude `90.4125`, radius `500`. Move the emulator with `adb emu geo fix <longitude> <latitude>` (longitude first). Clear the app's data between runs (`adb shell pm clear com.coffeeshopmobile`) so the cached rule and any session are dropped.

| Rule | Emulator position | Expected |
|---|---|---|
| Anyone | any | Welcome has no eyebrow or note. "Start Brewing Connections" goes straight to Landing. |
| Invitation code | any | Welcome shows INVITE ONLY and the invitation note. The join screen is today's code screen, unchanged. |
| Nearby | `adb emu geo fix 90.4125 23.8133` (≈333 m) | Welcome note "Join when you are at Riverside Café." Join screen: title "Join Riverside Café", "I'm here" block, no code field. **Check my location** → permission prompt → Landing. Finish sign-up choosing "anywhere" → account created. |
| Nearby | `adb emu geo fix 90.4125 23.8203` (≈1.1 km) | Warn callout "You need to be within 500 m of Riverside Café to join. Try again when you are there." Button reads "Check again". |
| Nearby or code | far position | Both blocks with OR between; the code button is outlined. The callout says "…to join without a code…". A valid code proceeds. |
| Nearby | location permission denied in system settings | Callout "The app needs your location once to check you're nearby. Allow it in Settings and try again." |

Confirm on the server that the walk-in account stored no location:

```bash
psql "<dev DATABASE_URL>" -c "select username, joined_via, latitude, longitude from users order by created_at desc limit 3;"
```

Expected: `joined_via = nearby`, `latitude` and `longitude` null for the account that chose "anywhere".

Revert `USE_PRODUCTION_SERVER` to `true` and confirm `git status --short mobile/src/config/devServer.ts` prints nothing.

- [ ] **Step 3: `mobile/README.md`**

Add a section directly after the existing "Verify (gate-off):" block:

```markdown
Verify (joining rules — nearby):
1. Point the app at a local server (`USE_PRODUCTION_SERVER = false`, server on `DEV_SERVER_PORT`) and set the
   rule in the web admin panel's Joining tab: venue `23.8103, 90.4125`, radius `500`.
2. `adb shell pm clear com.coffeeshopmobile` between runs — the rule is fetched once per app run.
3. Inside: `adb emu geo fix 90.4125 23.8133` (longitude first) → **Check my location** → Landing.
4. Outside: `adb emu geo fix 90.4125 23.8203` → warn callout "You need to be within 500 m of …".
5. Rule "nearby or code": both blocks appear with OR between; a valid code proceeds from anywhere.
6. Deny the location permission → "The app needs your location once …".
7. A walk-in who picks "anywhere" on the Location step has no stored location on the server
   (`joined_via = nearby`, `latitude`/`longitude` null): the proof position is never saved.
```

- [ ] **Step 4: `CLAUDE.md` and the mobile doc**

In `CLAUDE.md`, in the `### Mobile (/mobile/src)` list, replace the bullet that begins `- \`services/inviteApi.ts\` - closed-beta invite gate:` with these three bullets (keep the remainder of the original bullet's text about `InviteScreen` out — it is superseded):

```markdown
- `services/joinApi.ts` + `utils/joinPolicy.ts` - the server's joining rule on mobile: fail-closed `policy()` / module-cached `policyCached()` (one fetch per app run; `clearPolicyCache()` drops it), `checkNearby(lat, lng)` (yes/no only), and every piece of join copy as pure functions (`joinTitle`, `joinIntro`, `tooFarMessage`, `welcomeNote`, `locationProblemMessage`). `utils/joinPolicy.ts` has no native imports on purpose, so screens can use it under Jest.
- `services/deviceLocation.ts` - `getDevicePosition({maximumAge})`: permission + one fix, no alerts or UI state; rejects `DeviceLocationError('denied' | 'unavailable')`. Defaults to a fresh fix (`maximumAge: 0`). New code should use this; `LocationSelector` still has its own older GPS path.
- `services/inviteApi.ts` - invite codes: `validate(code)`, `request({email,message?,ageAttested})`, and the yes/no `required()` / `requiredCached()`. `screens/auth/OnboardingScreen.tsx` (welcome — `Eyebrow` "invite only" for rule `code`, a one-line note for every rule except `open`) → `screens/auth/InviteScreen.tsx` (first gating screen of signup: renders by rule — code entry + request form, an "I'm here" location check, or both; self-skips via `navigation.replace` when the rule is `open`). The pass it earns (`inviteCode` and/or `joinLatitude`/`joinLongitude`) rides through Landing → Terms → Location to `authApi.createAnonymousUser`.
```

In `docs/01_development/05_mobile_app.md`, add this subsection at the end of the `## Closed-beta invite gate` section (directly before the `## Shared types from \`shared/\`` heading):

```markdown
### Joining rules

The first gating screen (`InviteScreen`) renders by the server's joining rule from `GET /api/join/policy`:
`code` shows the invite-code entry, `nearby` shows an "I'm here" location check, `nearby_or_code` shows both,
and `open` skips the screen. The location check takes one fresh position (`services/deviceLocation.ts`),
asks `POST /api/join/check` for a yes/no, and on yes carries the position to account creation as
`joinLatitude` / `joinLongitude`. That position is proof of presence only: the server discards it after the
check, and the profile location is still chosen separately on the Location step. If the rule cannot be
loaded the app behaves as `code` (fail closed).
```

- [ ] **Step 5: Repo structure and roadmap**

In `docs/01_development/02_repo_structure.md`, in the mobile tree, directly after the line containing `onboarding/LocationScreen.tsx — final signup step` add (same leading whitespace as that line):

```
#   auth/InviteScreen.tsx — join gate: renders by joining rule (code / "I'm here" location check / both)
```

In `docs/00_overview/04_roadmap.md`, replace the row that begins `| Joining rules (server + web) | Done |` with:

```markdown
| Joining rules | Done | Per-server rule set at runtime in the admin Joining tab: open / code / nearby / nearby-or-code; location checked once at sign-up. Server, web and mobile |
```

- [ ] **Step 6: Full verification**

```bash
(cd mobile && npx jest && npx tsc --noEmit && npm run lint)
npm run check && npm run lint && npm run build && npm test
```

Expected: every command exits 0.

- [ ] **Step 7: Commit**

```bash
git add mobile/README.md CLAUDE.md docs/01_development/05_mobile_app.md docs/01_development/02_repo_structure.md docs/00_overview/04_roadmap.md
git commit -m "docs(join): knowledge base and on-device checklist for joining rules (mobile)"
```

---

## Release note

Installed app versions (≤ 1.3) only understand "code needed or not". After this plan ships in a new build, cut a test release as usual (bump `versionCode` / `versionName` in `mobile/android/app/build.gradle`, `./gradlew assembleRelease`, GitHub pre-release). Release builds always talk to production, where the rule stays `code`, so nothing changes for current users until a server chooses a nearby rule.
