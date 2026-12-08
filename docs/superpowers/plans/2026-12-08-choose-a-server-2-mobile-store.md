# Choose a Server — Plan 2 of 3: The App Reads Its Server From a Store

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the fixed server address from the mobile app: one module knows which server is active, every request and the WebSocket follow it, and each server keeps its own sign-in on the device.

**Architecture:** `services/serverStore.ts` is the only place that holds a server address. `apiClient`, `WebSocketContext`, `tosApi`, `avatarUrl` and the deep-link handler ask it. Sign-in data gains the server's host in its keys (`user:<host>`, Keychain `csrf_token:<host>`), with a one-time move of the old un-suffixed values. A new `ServerProvider` loads the choice before anything renders and keys everything below it by the server, so a switch unmounts the user, the socket, notifications and navigation and mounts them fresh.

**Tech Stack:** React Native 0.82, TypeScript, AsyncStorage, `react-native-keychain`, `@react-native-cookies/cookies`, Jest + `react-test-renderer`.

**Spec:** `docs/superpowers/specs/2026-12-01-choose-a-server-design.md` §3.1–§3.3, §4, §6
**Requires:** Plan 1 (`2026-12-08-choose-a-server-1-server.md`) merged — `ServerInfo` and `API_VERSION` come from it.
**Next plan:** `2026-12-08-choose-a-server-3-mobile-screens.md` (the screens that let a person change the server). After this plan the app behaves exactly as today: there is no way to choose another server yet.

## Global Constraints

- Work in `mobile/`. All paths below are relative to the repo root.
- **One place knows the address.** After this plan `https://coffeeshop.chat` appears in non-test code under `mobile/src` only in `services/serverStore.ts` (`RELEASE_SERVER`), `utils/parseDeepLink.ts` (the default for callers that do not say which server is active) and the Terms screen's links (Plan 3 moves those). `API_BASE_URL` no longer exists.
- Storage keys, verbatim: AsyncStorage `@active_server`, `@known_servers`, `user:<host>`, `@signin_per_server_v1`; Keychain service `csrf_token:<host>`. `<host>` is `host[:port]`, e.g. `coffeeshop.chat`.
- `http://` addresses are refused in release builds; dev builds (`__DEV__`) allow them for the emulator host.
- `fetchServerInfo` gives up after 10 seconds. Its outcomes, verbatim: `ok`, `not_a_server`, `too_new`, `unreachable`.
- The app never sends one server's session, CSRF token or cached profile to another server. `CookieManager.clearAll()` is never called.
- `CookieManager.clearByName` works on iOS only (it rejects on Android). The spec names it for both; on Android this plan overwrites each cookie with an expired one instead.
- `@shared/*` is **types only** at runtime in mobile (`mobile/babel.config.js` maps it to `mobile/src/types`). A runtime value from `shared/` needs a hand-kept copy under `mobile/src/types/` — `API_VERSION` gets one in Task 1.
- A root Vitest file must never **import** from `mobile/` (CI does not install mobile's `node_modules`). It may read a mobile file as text.
- Mobile type errors are load-bearing: `npx tsc --noEmit` must stay at 0 errors.
- Jest baseline on `main`: `cd mobile && npx jest` → 33 suites, 231 tests; **`__tests__/App.test.tsx` fails to load** (pre-existing: it imports the whole app and Jest has no native modules). It still fails after this plan and is the only suite allowed to fail.
- Screens and components under test that render a react-native-paper `TextInput` must be unmounted in `afterEach` (Task 1, Step 3 explains why).
- No new visuals in this plan.
- Before any emulator test: check the installed build and the server target —
  `adb shell dumpsys package com.coffeeshopmobile | grep -E "versionName|lastUpdateTime"` and `mobile/src/config/devServer.ts` (`USE_PRODUCTION_SERVER`). Never test against the production server; use a local one.
- Branch: `feat/choose-a-server-mobile-store` from `main` (after Plan 1 is merged). Commit after every task. Do not push or open a PR unless the founder asks.

## File Structure

| File | Responsibility |
|---|---|
| `mobile/src/utils/serverAddress.ts` (create) | pure: normalise an address, per-server key names, WebSocket URL, validate a server-info answer |
| `mobile/src/services/serverStore.ts` (create) | the active server, the servers used before, `fetchServerInfo`, what is known about the active server |
| `mobile/__mocks__/@react-native-async-storage/async-storage.js` (create) | lets any suite import AsyncStorage |
| `mobile/src/types/constants.ts` (modify) | `API_VERSION` copy |
| `mobile/src/config/devServer.ts` (modify) | comment only: read by the store alone |
| `mobile/src/services/apiClient.ts` (modify) | follows the store; per-server CSRF token and cookies; `API_BASE_URL` removed |
| `mobile/src/services/tosApi.ts`, `mobile/src/utils/avatarUrl.ts` (modify) | read the store |
| `mobile/src/contexts/UserContext.tsx` (modify) | cached user under `user:<host>` |
| `mobile/src/services/legacySignInMigration.ts` (create) | one-time move of the old keys |
| `mobile/src/contexts/ServerContext.tsx` (create) | `ServerProvider`, `useServer()`, `switchServer()` |
| `mobile/App.tsx` (modify) | waits for the store |
| `mobile/src/contexts/WebSocketContext.tsx` (modify) | socket address and session cookie from the store |
| `mobile/src/services/inviteApi.ts`, `joinApi.ts` (modify) | caches that a switch drops |
| `mobile/src/utils/parseDeepLink.ts`, `deepLinkHandler.ts`, `mobile/src/navigation/AppNavigator.tsx` (modify) | an https link is acted on only for the active server |
| `tests/unit/apiVersionMirror.test.ts` (create, root) | the copy of `API_VERSION` matches `shared/` |

---

### Task 1: A stable test run, address helpers, and the API-version copy

**Files:**
- Modify: `mobile/src/screens/auth/InviteScreen.test.tsx` (the `mount` helper, ~line 40)
- Create: `mobile/src/utils/serverAddress.ts`, `mobile/src/utils/serverAddress.test.ts`
- Modify: `mobile/src/types/constants.ts` (end of file)
- Create: `tests/unit/apiVersionMirror.test.ts`

**Interfaces:**
- Consumes: `type ServerInfo` from `@shared/schema`, `API_VERSION` from `shared/constants.ts` (Plan 1); `parsePublicJoinPolicy` from `mobile/src/utils/joinPolicy.ts`.
- Produces, from `@utils/serverAddress`:
  - `type AddressProblem = 'empty' | 'insecure' | 'invalid'`
  - `normalizeServerAddress(input: string, options?: {allowHttp?: boolean}): {ok: true; url: string} | {ok: false; problem: AddressProblem}`
  - `serverHost(url: string): string` (`host[:port]`), `userStorageKey(url): string`, `csrfKeychainService(url): string`, `webSocketUrl(url): string`
  - `type ServerInfoProblem = 'not_a_server' | 'too_new'`
  - `parseServerInfo(data: unknown, supportedApiVersion: number): {ok: true; info: ServerInfo} | {ok: false; problem: ServerInfoProblem}`
- Produces, from `@shared/constants` (mobile runtime copy): `API_VERSION: number`.

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull --ff-only origin main && git checkout -b feat/choose-a-server-mobile-store
```

- [ ] **Step 2: Record the baseline**

Run: `cd mobile && npx tsc --noEmit && npx jest 2>&1 | tail -6`
Expected: `tsc` prints nothing. Jest ends with `Test Suites: 1 failed, 32 passed, 33 total` and `Tests: 231 passed, 231 total` — **or** with one more failed suite and `1 failed, 230 passed`. The suite that always fails is `__tests__/App.test.tsx` (see Global Constraints). The extra one, when it appears, is a different suite on each run; Step 3 removes it.

- [ ] **Step 3: Stop the leaking timer that makes a random suite fail**

`InviteScreen.test.tsx` renders a react-native-paper `TextInput` and never unmounts it. `TextInput` keeps a timer running; it fires after Jest has torn the file's environment down, and the error (`window.dispatchEvent is not a function`) is reported against whichever suite the same worker runs next. This plan adds suites, which makes the collision more likely, so fix it first.

In `mobile/src/screens/auth/InviteScreen.test.tsx`:

Replace:

```tsx
const cafe = (rule: 'nearby' | 'nearby_or_code') => ({rule, venueName: 'Riverside Café', radiusMeters: 500});

const mount = async (policy: object) => {
  mockPolicyCached.mockResolvedValue(policy);
```

with:

```tsx
const cafe = (rule: 'nearby' | 'nearby_or_code') => ({rule, venueName: 'Riverside Café', radiusMeters: 500});

const mounted: renderer.ReactTestRenderer[] = [];
const mount = async (policy: object) => {
  mockPolicyCached.mockResolvedValue(policy);
```

Replace:

```tsx
  });
  return tree;
};
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
```

with:

```tsx
  });
  mounted.push(tree);
  return tree;
};
// Unmount after every test. Paper's TextInput keeps a timer running; left
// mounted, it fires after Jest has torn this file's environment down and the
// resulting error lands in whichever suite the worker runs next — a different
// suite failed at random on most full runs.
afterEach(async () => {
  for (const tree of mounted.splice(0)) {
    await act(async () => tree.unmount());
  }
});
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
```

Run the whole suite three times: `cd mobile && for i in 1 2 3; do npx jest 2>&1 | grep -E "^Tests:|^Test Suites:"; done`
Expected, all three times: `Test Suites: 1 failed, 32 passed, 33 total` and `Tests:       231 passed, 231 total`.

- [ ] **Step 4: Write the failing tests for the pure module**

Create `mobile/src/utils/serverAddress.test.ts`:

```ts
import {
  normalizeServerAddress,
  serverHost,
  userStorageKey,
  csrfKeychainService,
  webSocketUrl,
  parseServerInfo,
} from './serverAddress';

const url = (input: string, allowHttp = false) => {
  const result = normalizeServerAddress(input, {allowHttp});
  return result.ok ? result.url : result.problem;
};

describe('normalizeServerAddress', () => {
  it('accepts a plain host and assumes https', () => {
    expect(url('chat.example.org')).toBe('https://chat.example.org');
    expect(url('  Chat.Example.ORG  ')).toBe('https://chat.example.org');
    expect(url('192.168.1.20')).toBe('https://192.168.1.20');
  });
  it('accepts an https address, with or without a trailing slash', () => {
    expect(url('https://chat.example.org')).toBe('https://chat.example.org');
    expect(url('https://chat.example.org/')).toBe('https://chat.example.org');
    expect(url('HTTPS://chat.example.org')).toBe('https://chat.example.org');
  });
  it('keeps a port, and drops the default one', () => {
    expect(url('chat.example.org:8443')).toBe('https://chat.example.org:8443');
    expect(url('https://chat.example.org:443')).toBe('https://chat.example.org');
  });
  it('accepts a share link', () => {
    expect(url('coffeeshop://server/chat.example.org')).toBe('https://chat.example.org');
    expect(url('coffeeshop://server/chat.example.org:8443/')).toBe('https://chat.example.org:8443');
  });
  it('REJECTS http:// unless the build allows it (dev builds only)', () => {
    expect(url('http://chat.example.org')).toBe('insecure');
    expect(url('coffeeshop://server/http://10.0.2.2:5001')).toBe('insecure');
    expect(url('http://10.0.2.2:5001', true)).toBe('http://10.0.2.2:5001');
    expect(url('coffeeshop://server/http://10.0.2.2:5001', true)).toBe('http://10.0.2.2:5001');
    expect(url('http://localhost:5001', true)).toBe('http://localhost:5001');
    expect(url('http://example.org:80', true)).toBe('http://example.org');
  });
  it('rejects an empty address', () => {
    expect(url('')).toBe('empty');
    expect(url('   ')).toBe('empty');
  });
  it('rejects junk', () => {
    for (const junk of [
      'not a server',
      'example',
      'localhost',
      'ftp://example.org',
      'example.org/path',
      'https://example.org/a?b=1',
      'user@example.org',
      'example.org:99999',
      'example.org:0',
      '-bad.example.org',
      'example..org',
      '999.1.1.1',
      '1.2.3',
      '[::1]',
      'https://',
      'coffeeshop://server/',
    ]) {
      expect(url(junk)).toBe('invalid');
    }
  });
});

describe('per-server names', () => {
  it('serverHost is host[:port]', () => {
    expect(serverHost('https://coffeeshop.chat')).toBe('coffeeshop.chat');
    expect(serverHost('https://chat.example.org:8443')).toBe('chat.example.org:8443');
    expect(serverHost('http://10.0.2.2:5001')).toBe('10.0.2.2:5001');
  });
  it('storage keys carry the host, so two servers never share an entry', () => {
    expect(userStorageKey('https://coffeeshop.chat')).toBe('user:coffeeshop.chat');
    expect(userStorageKey('https://chat.example.org')).toBe('user:chat.example.org');
    expect(csrfKeychainService('https://coffeeshop.chat')).toBe('csrf_token:coffeeshop.chat');
    expect(csrfKeychainService('https://chat.example.org:8443')).toBe('csrf_token:chat.example.org:8443');
  });
  it('webSocketUrl follows the scheme', () => {
    expect(webSocketUrl('https://coffeeshop.chat')).toBe('wss://coffeeshop.chat/ws');
    expect(webSocketUrl('http://10.0.2.2:5001')).toBe('ws://10.0.2.2:5001/ws');
  });
});

describe('parseServerInfo', () => {
  const good = {
    software: 'coffeeshop',
    apiVersion: 1,
    name: 'Riverside Café',
    operator: {name: 'Riverside Café Ltd', contact: 'hello@example.org'},
    join: {rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500},
    features: {pushProjectId: 'demo-push-project', beanEarning: true, voiceNotes: false},
    links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'},
  };

  it('passes a well-formed answer through, dropping unknown keys', () => {
    expect(parseServerInfo(good, 1)).toEqual({ok: true, info: good});
    expect(parseServerInfo({...good, extra: 1}, 1)).toEqual({ok: true, info: good});
  });
  it('anything that is not a CoffeeShop server is not_a_server', () => {
    for (const bad of [
      null,
      undefined,
      'x',
      5,
      [],
      {},
      {...good, software: 'mastodon'},
      {...good, apiVersion: '1'},
      {...good, apiVersion: 0},
      {...good, apiVersion: 1.5},
      {...good, name: ''},
      {...good, name: 7},
    ]) {
      expect(parseServerInfo(bad, 1)).toEqual({ok: false, problem: 'not_a_server'});
    }
  });
  it('a newer interface than this app supports is too_new, whatever else it says', () => {
    expect(parseServerInfo({...good, apiVersion: 2}, 1)).toEqual({ok: false, problem: 'too_new'});
    expect(parseServerInfo({software: 'coffeeshop', apiVersion: 3}, 1)).toEqual({ok: false, problem: 'too_new'});
    expect(parseServerInfo({...good, apiVersion: 2}, 2).ok).toBe(true);
  });
  it('missing optional parts fail closed', () => {
    expect(parseServerInfo({software: 'coffeeshop', apiVersion: 1, name: '  Bare  '}, 1)).toEqual({
      ok: true,
      info: {
        software: 'coffeeshop',
        apiVersion: 1,
        name: 'Bare',
        operator: {name: null, contact: null},
        join: {rule: 'code', venueName: null, radiusMeters: null},
        features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
        links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'},
      },
    });
  });
  it('does not trust what an unknown server sends', () => {
    const parsed = parseServerInfo(
      {
        ...good,
        name: 'x'.repeat(500),
        operator: {name: 'y'.repeat(500), contact: 5},
        features: {pushProjectId: 5, beanEarning: 'yes', voiceNotes: 1},
        links: {terms: 'https://evil.example/tos', privacy: '//evil.example/p', childSafety: '/ok.md'},
      },
      1,
    );
    if (!parsed.ok) {
      throw new Error('expected ok');
    }
    expect(parsed.info.name).toHaveLength(60);
    expect(parsed.info.operator).toEqual({name: 'y'.repeat(80), contact: null});
    expect(parsed.info.features).toEqual({pushProjectId: null, beanEarning: false, voiceNotes: false});
    expect(parsed.info.links).toEqual({terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/ok.md'});
  });
});
```

- [ ] **Step 5: Run to verify it fails**

Run: `cd mobile && npx jest src/utils/serverAddress.test.ts`
Expected: FAIL — cannot find module `./serverAddress`.

- [ ] **Step 6: Write the pure module**

Create `mobile/src/utils/serverAddress.ts`:

```ts
// Server addresses — pure helpers (no native or network imports, so screens and
// tests can use them directly). Types only from @shared/schema: at runtime
// @shared maps to mobile/src/types.
import type {ServerInfo} from '@shared/schema';
import {parsePublicJoinPolicy} from './joinPolicy';

export type AddressProblem = 'empty' | 'insecure' | 'invalid';
export type NormalizedAddress = {ok: true; url: string} | {ok: false; problem: AddressProblem};

const SHARE_LINK_PREFIX = 'coffeeshop://server/';
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function validHost(host: string, allowLocal: boolean): boolean {
  if (!host || host.length > 253) {
    return false;
  }
  const ip = IPV4.exec(host);
  if (ip) {
    return ip.slice(1).every(part => Number(part) <= 255);
  }
  if (host === 'localhost') {
    return allowLocal;
  }
  const labels = host.split('.');
  return labels.length >= 2 && labels.every(l => HOST_LABEL.test(l)) && /[a-z]/.test(labels[labels.length - 1]);
}

/**
 * Turn what a person typed (or a share link) into `https://host[:port]`.
 * Accepts `chat.example.org`, `https://chat.example.org/` and
 * `coffeeshop://server/chat.example.org`. `http://` is refused unless
 * `allowHttp` is set (dev builds only, for the emulator host). A path, a
 * query, a user name or anything else that is not just an address is refused.
 */
export function normalizeServerAddress(input: string, options: {allowHttp?: boolean} = {}): NormalizedAddress {
  const allowHttp = options.allowHttp === true;
  const invalid: NormalizedAddress = {ok: false, problem: 'invalid'};
  let rest = input.trim();
  if (!rest) {
    return {ok: false, problem: 'empty'};
  }
  if (rest.toLowerCase().startsWith(SHARE_LINK_PREFIX)) {
    rest = rest.slice(SHARE_LINK_PREFIX.length);
  }
  let scheme = 'https';
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    rest = rest.slice(schemeMatch[0].length);
    if (scheme === 'http' && !allowHttp) {
      return {ok: false, problem: 'insecure'};
    }
    if (scheme !== 'http' && scheme !== 'https') {
      return invalid;
    }
  }
  rest = rest.replace(/\/+$/, '').toLowerCase();
  const match = /^([^\s/?#@\\:]+)(?::(\d{1,5}))?$/.exec(rest);
  if (!match || !validHost(match[1], allowHttp)) {
    return invalid;
  }
  let port = match[2] ? Number(match[2]) : null;
  if (port !== null && (port < 1 || port > 65535)) {
    return invalid;
  }
  if (port === (scheme === 'https' ? 443 : 80)) {
    port = null;
  }
  return {ok: true, url: `${scheme}://${match[1]}${port === null ? '' : `:${port}`}`};
}

/** `host[:port]` — what a server is called on screen and in storage keys. */
export const serverHost = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/+$/, '');

/** AsyncStorage key of the cached signed-in user for one server. */
export const userStorageKey = (url: string): string => `user:${serverHost(url)}`;

/** Keychain service holding the CSRF token for one server. */
export const csrfKeychainService = (url: string): string => `csrf_token:${serverHost(url)}`;

/** `https://host` → `wss://host/ws` (and `http://` → `ws://`, dev only). */
export const webSocketUrl = (url: string): string => `${url.replace(/^http/, 'ws')}/ws`;

export type ServerInfoProblem = 'not_a_server' | 'too_new';
export type ParsedServerInfo = {ok: true; info: ServerInfo} | {ok: false; problem: ServerInfoProblem};

const DEFAULT_LINKS = {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'};

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
// Text from a server we do not know is cut to the lengths our own server allows.
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
// Only a path on the same server is accepted: a server must not be able to send people elsewhere.
const localPath = (v: unknown, fallback: string): string =>
  typeof v === 'string' && /^\/[^/\\]/.test(v) ? v : fallback;

/**
 * Validate the body of GET /api/server-info. `not_a_server` for anything that
 * is not a CoffeeShop server; `too_new` when it speaks a newer interface than
 * this app. The version is checked before the rest of the shape, because a
 * newer server may have changed that shape. Optional parts fail closed: a
 * missing feature is off, a missing joining rule reads as "code".
 */
export function parseServerInfo(data: unknown, supportedApiVersion: number): ParsedServerInfo {
  const d = asRecord(data);
  const version = d.apiVersion;
  if (d.software !== 'coffeeshop' || typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return {ok: false, problem: 'not_a_server'};
  }
  if (version > supportedApiVersion) {
    return {ok: false, problem: 'too_new'};
  }
  const name = text(d.name, 60);
  if (!name) {
    return {ok: false, problem: 'not_a_server'};
  }
  const operator = asRecord(d.operator);
  const features = asRecord(d.features);
  const links = asRecord(d.links);
  return {
    ok: true,
    info: {
      software: 'coffeeshop',
      apiVersion: version,
      name,
      operator: {name: text(operator.name, 80), contact: text(operator.contact, 200)},
      join: parsePublicJoinPolicy(d.join),
      features: {
        pushProjectId: text(features.pushProjectId, 200),
        beanEarning: features.beanEarning === true,
        voiceNotes: features.voiceNotes === true,
      },
      links: {
        terms: localPath(links.terms, DEFAULT_LINKS.terms),
        privacy: localPath(links.privacy, DEFAULT_LINKS.privacy),
        childSafety: localPath(links.childSafety, DEFAULT_LINKS.childSafety),
      },
    },
  };
}
```

- [ ] **Step 7: Give the app its copy of `API_VERSION`, and pin it**

In `mobile/src/types/constants.ts`:

Replace:

```ts
};
```

with:

```ts
};

// The newest server interface this app understands. Mirrors
// shared/constants.ts#API_VERSION (tests/unit/apiVersionMirror.test.ts keeps the
// two equal). A server that reports a higher apiVersion is refused as "too new".
export const API_VERSION = 1;
```

Create `tests/unit/apiVersionMirror.test.ts` (repo root, run by Vitest):

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { API_VERSION } from "@shared/constants";

// The mobile app cannot import VALUES from shared/ at runtime (its @shared alias
// points at mobile/src/types), so it keeps its own copy of API_VERSION — the
// newest interface that app understands. The two must move together.
//
// The mobile file is read as text, not imported: a root test must never import
// from mobile/ (CI does not install mobile's node_modules).
describe("API_VERSION mirror", () => {
  it("mobile/src/types/constants.ts carries the same number as shared/constants.ts", () => {
    const file = fileURLToPath(new URL("../../mobile/src/types/constants.ts", import.meta.url));
    const match = /^export const API_VERSION = (\d+);$/m.exec(readFileSync(file, "utf8"));
    expect(match, "mobile/src/types/constants.ts must export API_VERSION as a plain number").not.toBeNull();
    expect(Number(match![1])).toBe(API_VERSION);
  });
});
```

- [ ] **Step 8: Run tests and type-check**

Run: `cd mobile && npx jest src/utils/serverAddress.test.ts src/screens/auth/InviteScreen.test.tsx && npx tsc --noEmit`
Expected: PASS (15 + 11 tests); `tsc` prints nothing.

Run (repo root): `npx vitest run tests/unit/apiVersionMirror.test.ts tests/unit/joinPolicy.test.ts`
Expected: 2 files passed.

- [ ] **Step 9: Commit**

```bash
git add mobile/src/screens/auth/InviteScreen.test.tsx mobile/src/utils/serverAddress.ts mobile/src/utils/serverAddress.test.ts mobile/src/types/constants.ts tests/unit/apiVersionMirror.test.ts
git commit -m "feat(mobile): server address helpers and API_VERSION copy; fix leaking timer in InviteScreen test"
```

---

### Task 2: `serverStore` — the one place that knows the address

**Files:**
- Create: `mobile/src/services/serverStore.ts`, `mobile/src/services/serverStore.test.ts`
- Create: `mobile/__mocks__/@react-native-async-storage/async-storage.js`
- Modify: `mobile/src/config/devServer.ts` (comment only)

**Interfaces:**
- Consumes: `normalizeServerAddress`, `parseServerInfo`, `serverHost` (Task 1); `USE_PRODUCTION_SERVER`, `DEV_SERVER_PORT` (`config/devServer.ts`); `API_VERSION` (Task 1).
- Produces, from `@services/serverStore`:
  - `DEFAULT_SERVER: string`, `ALLOW_HTTP: boolean`
  - `getActiveServer(): string`, `isDefaultServer(): boolean`
  - `loadServerStore(): Promise<void>`
  - `setActiveServer(url: string, serverInfo?: ServerInfo): Promise<void>`
  - `type KnownServer = {url: string; name: string}`, `knownServers(): Promise<KnownServer[]>`
  - `type ServerCheck = {outcome: 'ok'; info: ServerInfo} | {outcome: 'not_a_server'} | {outcome: 'too_new'} | {outcome: 'unreachable'}`
  - `fetchServerInfo(url: string): Promise<ServerCheck>`
  - `getActiveServerInfo(): ServerInfo | null`, `loadActiveServerInfo(): Promise<ServerInfo | null>`

The spec lists `normalizeServerAddress` under `serverStore.ts`. It lives in `utils/serverAddress.ts` instead, with the other pure helpers, so that screens can use it under Jest without loading AsyncStorage; `serverStore.ts` is still the only module that holds an address.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/services/serverStore.test.ts`:

```ts
const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
    setItem: jest.fn((k: string, v: string) => {
      mockStore.set(k, v);
      return Promise.resolve();
    }),
    removeItem: jest.fn((k: string) => {
      mockStore.delete(k);
      return Promise.resolve();
    }),
  },
}));

import {
  DEFAULT_SERVER,
  getActiveServer,
  isDefaultServer,
  loadServerStore,
  setActiveServer,
  knownServers,
  fetchServerInfo,
  getActiveServerInfo,
  loadActiveServerInfo,
} from './serverStore';

const OTHER = 'https://chat.example.org';
const THIRD = 'https://third.example.org';

const info = (over: Record<string, unknown> = {}) => ({
  software: 'coffeeshop' as const,
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: 'Riverside Café Ltd', contact: 'hello@example.org'},
  join: {rule: 'open' as const, venueName: null, radiusMeters: null},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'},
  ...over,
});

const fetchMock = jest.fn();
const respond = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

beforeEach(async () => {
  mockStore.clear();
  fetchMock.mockReset();
  (globalThis as any).fetch = fetchMock;
  await loadServerStore(); // back to the default server, nothing known about it
});

describe('the active server', () => {
  it('is the default until one is chosen — and the committed default is the official server', () => {
    // Also pins config/devServer.ts: USE_PRODUCTION_SERVER must be committed as true.
    expect(DEFAULT_SERVER).toBe('https://coffeeshop.chat');
    expect(getActiveServer()).toBe(DEFAULT_SERVER);
    expect(isDefaultServer()).toBe(true);
  });

  it('a chosen server is active at once and survives a restart', async () => {
    await setActiveServer(OTHER, info());
    expect(getActiveServer()).toBe(OTHER);
    expect(isDefaultServer()).toBe(false);
    expect(mockStore.get('@active_server')).toBe(OTHER);

    await loadServerStore(); // what start-up does
    expect(getActiveServer()).toBe(OTHER);
  });

  it('choosing the default removes the saved choice rather than storing it', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(DEFAULT_SERVER);
    expect(getActiveServer()).toBe(DEFAULT_SERVER);
    expect(mockStore.has('@active_server')).toBe(false);
  });

  it('a saved address that makes no sense falls back to the default', async () => {
    mockStore.set('@active_server', 'not a server');
    await loadServerStore();
    expect(getActiveServer()).toBe(DEFAULT_SERVER);
  });
});

describe('knownServers', () => {
  it('always starts with the default server', async () => {
    expect(await knownServers()).toEqual([{url: DEFAULT_SERVER, name: 'coffeeshop.chat'}]);
  });

  it('lists used servers most recent first, with their last known name', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(THIRD, info({name: 'Third Place'}));
    expect(await knownServers()).toEqual([
      {url: DEFAULT_SERVER, name: 'coffeeshop.chat'},
      {url: THIRD, name: 'Third Place'},
      {url: OTHER, name: 'Riverside Café'},
    ]);
  });

  it('keeps the name when a server is chosen again without fresh info, and lists it once', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(DEFAULT_SERVER);
    await setActiveServer(OTHER);
    expect(await knownServers()).toEqual([
      {url: DEFAULT_SERVER, name: 'coffeeshop.chat'},
      {url: OTHER, name: 'Riverside Café'},
    ]);
  });

  it('survives a damaged list', async () => {
    mockStore.set('@known_servers', '{not json');
    expect(await knownServers()).toEqual([{url: DEFAULT_SERVER, name: 'coffeeshop.chat'}]);
    mockStore.set('@known_servers', JSON.stringify([{url: OTHER}, 'x', null, {url: THIRD, name: 'Third Place'}]));
    expect(await knownServers()).toEqual([
      {url: DEFAULT_SERVER, name: 'coffeeshop.chat'},
      {url: THIRD, name: 'Third Place'},
    ]);
  });
});

describe('fetchServerInfo', () => {
  it('ok: asks <server>/api/server-info without credentials and returns the checked answer', async () => {
    fetchMock.mockResolvedValue(respond(200, info()));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'ok', info: info()});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://chat.example.org/api/server-info');
    expect(fetchMock.mock.calls[0][1].credentials).toBe('omit');
  });

  it('not_a_server: a 404, another kind of website, or an answer that is not JSON', async () => {
    fetchMock.mockResolvedValue(respond(404, {message: 'Not found'}));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
    fetchMock.mockResolvedValue(respond(200, {software: 'something-else'}));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
  });

  it('too_new: the server speaks a newer interface than this app', async () => {
    fetchMock.mockResolvedValue(respond(200, info({apiVersion: 2})));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'too_new'});
  });

  it('unreachable: no connection, or the server is failing', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'unreachable'});
    fetchMock.mockResolvedValue(respond(503, {}));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'unreachable'});
  });

  it('unreachable: gives up after ten seconds', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: {signal: AbortSignal}) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
            );
          }),
      );
      const pending = fetchServerInfo(OTHER);
      jest.advanceTimersByTime(9_999);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
      jest.advanceTimersByTime(1);
      await expect(pending).resolves.toEqual({outcome: 'unreachable'});
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('what is known about the active server', () => {
  it('is nothing until loaded; then one fetch is shared', async () => {
    fetchMock.mockResolvedValue(respond(200, info()));
    expect(getActiveServerInfo()).toBeNull();
    const [a, b] = await Promise.all([loadActiveServerInfo(), loadActiveServerInfo()]);
    expect(a).toEqual(info());
    expect(b).toEqual(info());
    expect(getActiveServerInfo()).toEqual(info());
    await loadActiveServerInfo();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_SERVER}/api/server-info`);
  });

  it('a failed load is not kept: the next call tries again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    expect(await loadActiveServerInfo()).toBeNull();
    expect(getActiveServerInfo()).toBeNull();
    fetchMock.mockResolvedValue(respond(200, info()));
    expect(await loadActiveServerInfo()).toEqual(info());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('info handed over when choosing a server needs no request', async () => {
    await setActiveServer(OTHER, info());
    expect(getActiveServerInfo()).toEqual(info());
    expect(await loadActiveServerInfo()).toEqual(info());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never answers for a different server than the active one', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(THIRD);
    expect(getActiveServerInfo()).toBeNull();
    fetchMock.mockResolvedValue(respond(200, info({name: 'Third Place'})));
    expect((await loadActiveServerInfo())?.name).toBe('Third Place');
    expect(fetchMock.mock.calls[0][0]).toBe('https://third.example.org/api/server-info');
  });

  it('an answer that arrives after a switch is not kept for the new server', async () => {
    let answer!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const slow = loadActiveServerInfo(); // for the default server
    await setActiveServer(OTHER);
    answer(respond(200, info({name: 'The default server'})));
    await slow;
    expect(getActiveServerInfo()).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest src/services/serverStore.test.ts`
Expected: FAIL — cannot find module `./serverStore`.

- [ ] **Step 3: Write the store**

Create `mobile/src/services/serverStore.ts`:

```ts
// The one place that knows which server the app talks to. Everything else asks
// getActiveServer(); nothing else may hold a server address.
import {Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {API_VERSION} from '@shared/constants';
import type {ServerInfo} from '@shared/schema';
import {USE_PRODUCTION_SERVER, DEV_SERVER_PORT} from '../config/devServer';
import {normalizeServerAddress, parseServerInfo, serverHost} from '../utils/serverAddress';

const ACTIVE_KEY = '@active_server';
const KNOWN_KEY = '@known_servers';
const KNOWN_LIMIT = 20;
const INFO_TIMEOUT_MS = 10_000;

/** A fork changes this one constant to ship its own default server. */
const RELEASE_SERVER = 'https://coffeeshop.chat';

// The Android emulator reaches the host machine as 10.0.2.2; the iOS simulator as localhost.
const devServer = (): string => `http://${Platform.OS === 'android' ? '10.0.2.2' : 'localhost'}:${DEV_SERVER_PORT}`;

/** Release builds: always RELEASE_SERVER. Dev builds: the config/devServer.ts switch. */
export const DEFAULT_SERVER: string = __DEV__ && !USE_PRODUCTION_SERVER ? devServer() : RELEASE_SERVER;

/** http:// addresses are accepted in dev builds only (the emulator host). */
export const ALLOW_HTTP: boolean = __DEV__;

let active: string = DEFAULT_SERVER;

// What GET /api/server-info said about the active server. `infoServer` names the
// server the other two belong to, so nothing about one server is read for another.
let infoServer: string | null = null;
let info: ServerInfo | null = null;
let infoRequest: Promise<ServerInfo | null> | null = null;

function rememberInfo(next: ServerInfo | null): void {
  infoServer = active;
  info = next;
  infoRequest = next ? Promise.resolve(next) : null;
}

export const getActiveServer = (): string => active;
export const isDefaultServer = (): boolean => active === DEFAULT_SERVER;

/**
 * Read the saved choice. Call once at start-up, before the first request
 * (ServerProvider does, and renders nothing until it resolves). No saved
 * choice, or one this build may not use, means the default server.
 */
export async function loadServerStore(): Promise<void> {
  let next = DEFAULT_SERVER;
  try {
    const saved = await AsyncStorage.getItem(ACTIVE_KEY);
    const parsed = saved ? normalizeServerAddress(saved, {allowHttp: ALLOW_HTTP}) : null;
    if (parsed?.ok) {
      next = parsed.url;
    }
  } catch (error) {
    console.error('Failed to read the saved server:', error);
  }
  active = next;
  rememberInfo(null);
}

export type KnownServer = {url: string; name: string};

async function readKnown(): Promise<KnownServer[]> {
  try {
    const raw = await AsyncStorage.getItem(KNOWN_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) {
      return [];
    }
    return list.filter(
      (s): s is KnownServer => !!s && typeof s.url === 'string' && typeof s.name === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Servers this device has used, most recent first, with their last known name.
 * The default server is always the first entry, so there is always a way back.
 */
export async function knownServers(): Promise<KnownServer[]> {
  const others = (await readKnown()).filter(s => s.url !== DEFAULT_SERVER);
  return [{url: DEFAULT_SERVER, name: serverHost(DEFAULT_SERVER)}, ...others];
}

/**
 * Make `url` (already normalised) the active server and remember the choice.
 * Choosing the default server removes the saved choice instead of storing it,
 * so a later change of DEFAULT_SERVER still takes effect. Pass the server's
 * info when it was just fetched: it saves a second request.
 */
export async function setActiveServer(url: string, serverInfo?: ServerInfo): Promise<void> {
  active = url;
  rememberInfo(serverInfo ?? null);
  try {
    if (url === DEFAULT_SERVER) {
      await AsyncStorage.removeItem(ACTIVE_KEY);
      return;
    }
    await AsyncStorage.setItem(ACTIVE_KEY, url);
    const known = await readKnown();
    const name = serverInfo?.name ?? known.find(s => s.url === url)?.name ?? serverHost(url);
    const next = [{url, name}, ...known.filter(s => s.url !== url)].slice(0, KNOWN_LIMIT);
    await AsyncStorage.setItem(KNOWN_KEY, JSON.stringify(next));
  } catch (error) {
    console.error('Failed to save the chosen server:', error);
  }
}

export type ServerCheck =
  | {outcome: 'ok'; info: ServerInfo}
  | {outcome: 'not_a_server'}
  | {outcome: 'too_new'}
  | {outcome: 'unreachable'};

/**
 * Ask a server what it is. Never throws. Plain fetch on purpose: this runs
 * against servers the app has no session with, so no cookie and no CSRF token
 * may ride along. Gives up after ten seconds.
 */
export async function fetchServerInfo(url: string): Promise<ServerCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INFO_TIMEOUT_MS);
  try {
    const response = await fetch(`${url}/api/server-info`, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      credentials: 'omit',
      signal: controller.signal,
    });
    if (response.status >= 500) {
      return {outcome: 'unreachable'};
    }
    if (!response.ok) {
      return {outcome: 'not_a_server'};
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return {outcome: 'not_a_server'};
    }
    const parsed = parseServerInfo(body, API_VERSION);
    return parsed.ok ? {outcome: 'ok', info: parsed.info} : {outcome: parsed.problem};
  } catch {
    return {outcome: 'unreachable'};
  } finally {
    clearTimeout(timer);
  }
}

/** What is known about the active server right now; null until it has been loaded. */
export const getActiveServerInfo = (): ServerInfo | null => (infoServer === active ? info : null);

/**
 * The active server's info, fetched once and then shared. Only a SUCCESSFUL
 * load is kept: a failed one resolves null and the next call fetches again.
 */
export function loadActiveServerInfo(): Promise<ServerInfo | null> {
  if (infoRequest && infoServer === active) {
    return infoRequest;
  }
  const server = active;
  infoServer = server;
  info = null;
  const request: Promise<ServerInfo | null> = fetchServerInfo(server).then(result => {
    const loaded = result.outcome === 'ok' ? result.info : null;
    if (infoServer === server && infoRequest === request) {
      info = loaded;
      if (!loaded) {
        infoRequest = null;
      }
    }
    return loaded;
  });
  infoRequest = request;
  return request;
}
```

- [ ] **Step 4: Let every suite import AsyncStorage**

From Task 3 on, most of the app imports `serverStore`, and `serverStore` imports AsyncStorage, which throws at import time under Jest (it has no native binary). Rather than add a mock to every suite, give Jest one for the package.

Create `mobile/__mocks__/@react-native-async-storage/async-storage.js`:

```js
/**
 * AsyncStorage has no native binary under Jest and throws at import time.
 * services/serverStore.ts imports it and is itself imported by most of the app,
 * so without this stub nearly every suite would have to mock AsyncStorage by
 * hand. This is the library's own in-memory mock.
 *
 * Jest applies this automatically for the node_modules package of the same
 * name. A suite that cares what is stored still declares its own
 * `jest.mock('@react-native-async-storage/async-storage', factory)`.
 */
module.exports = require('@react-native-async-storage/async-storage/jest/async-storage-mock');
```

- [ ] **Step 5: Say in `devServer.ts` who reads it**

In `mobile/src/config/devServer.ts`:

Replace:

```ts
/**
 * Local-dev server targeting (single source — apiClient AND WebSocketContext
 * both consume this; never duplicate these literals elsewhere).
 *
 * Release builds ALWAYS hit production regardless of these values.
 * To test a dev build against a local server:
```

with:

```ts
/**
 * Local-dev server targeting. Read by services/serverStore.ts ONLY, which turns
 * it into DEFAULT_SERVER — never read these values, or repeat these literals,
 * anywhere else.
 *
 * Release builds ALWAYS default to production regardless of these values.
 * To test a dev build against a local server:
```

Replace:

```ts
 * Revert before committing — dev builds default to production on purpose so
 * an unconfigured checkout behaves like the shipped app.
 */
```

with:

```ts
 * Revert before committing — dev builds default to production on purpose so
 * an unconfigured checkout behaves like the shipped app (serverStore.test.ts
 * fails if this is committed as false).
 *
 * This sets the DEFAULT only. A server chosen in the app is saved on the device
 * and wins over it until the default is chosen again or the app's data is cleared.
 */
```

- [ ] **Step 6: Run tests and type-check**

Run: `cd mobile && npx jest src/services/serverStore.test.ts && npx tsc --noEmit`
Expected: PASS (18 tests); `tsc` prints nothing.

- [ ] **Step 7: Commit**

```bash
git add mobile/src/services/serverStore.ts mobile/src/services/serverStore.test.ts "mobile/__mocks__/@react-native-async-storage/async-storage.js" mobile/src/config/devServer.ts
git commit -m "feat(mobile): serverStore — active server, known servers, fetchServerInfo"
```

---

### Task 3: `apiClient` follows the store; sign-in data per server

**Files:**
- Modify: `mobile/src/services/apiClient.ts`, `mobile/src/services/apiClient.test.ts`
- Modify: `mobile/src/services/tosApi.ts`, `mobile/src/services/tosApi.test.ts`
- Modify: `mobile/src/utils/avatarUrl.ts`, `mobile/src/utils/avatarUrl.test.ts`, `mobile/src/components/AvatarTile.test.tsx`

**Interfaces:**
- Consumes: `getActiveServer` (Task 2); `csrfKeychainService` (Task 1).
- Produces, on the `apiClient` singleton (unchanged names; each gains an optional last parameter `server: string = getActiveServer()`):
  `getCsrfToken(server?)`, `storeCsrfToken(token, server?)`, `refreshCsrfToken(server?)`, `getCookieHeader(server?)`, `storeCookiesFromResponse(response, server?)`, `clearSession(server?)`.
  `request` / `get` / `post` / `put` / `patch` / `delete` keep their signatures.
- **Removed:** the `API_BASE_URL` export.

- [ ] **Step 1: Write the failing tests**

Replace the whole of `mobile/src/services/apiClient.test.ts` with (the first two `describe` blocks are today's tests, unchanged in what they check):

```ts
const fetchMock = jest.fn();
(globalThis as any).fetch = fetchMock;

// Cookies and Keychain entries are held per URL / per service, like the real
// stores, so a test can see exactly which server's data a call touched.
const mockCookies: Record<string, Record<string, {name: string; value: string}>> = {};
jest.mock('@react-native-cookies/cookies', () => ({
  __esModule: true,
  default: {
    get: jest.fn(async (url: string) => mockCookies[url] ?? {}),
    set: jest.fn(async () => true),
    setFromResponse: jest.fn(async () => true),
    clearByName: jest.fn(async () => true),
    clearAll: jest.fn(async () => true),
  },
}));
const mockKeychain: Record<string, string> = {};
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async ({service}: {service: string}) =>
    service in mockKeychain ? {password: mockKeychain[service]} : false,
  ),
  setGenericPassword: jest.fn(async (_user: string, password: string, {service}: {service: string}) => {
    mockKeychain[service] = password;
    return true;
  }),
  resetGenericPassword: jest.fn(async ({service}: {service: string}) => {
    delete mockKeychain[service];
    return true;
  }),
}));
let mockServer = 'https://coffeeshop.chat';
jest.mock('./serverStore', () => ({getActiveServer: () => mockServer}));

import {Platform} from 'react-native';
import CookieManager from '@react-native-cookies/cookies';
import { apiClient } from './apiClient';

const A = 'https://coffeeshop.chat';
const B = 'https://chat.example.org';
const okResponse = (body: unknown = { ok: true }, headers: Record<string, string> = {}) => ({
  ok: true,
  text: async () => JSON.stringify(body),
  json: async () => body,
  headers: { get: (name: string) => headers[name] ?? null },
});

beforeEach(() => {
  jest.clearAllMocks(); // call history only — the store-backed implementations above stay
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(okResponse());
  mockServer = A;
  for (const key of Object.keys(mockCookies)) delete mockCookies[key];
  for (const key of Object.keys(mockKeychain)) delete mockKeychain[key];
  mockKeychain['csrf_token:coffeeshop.chat'] = 'csrf-test-token';
  // Reset the in-memory CSRF cache so the Keychain mock is consulted each time
  (apiClient as any).csrfTokens.clear();
});

describe('apiClient extraHeaders', () => {
  it('merges extraHeaders into the request when provided', async () => {
    await apiClient.post('/api/x', { a: 1 }, { 'x-attestation-token': 'TOK', 'x-attestation-platform': 'android' });
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers['x-attestation-token']).toBe('TOK');
    expect(init.headers['x-attestation-platform']).toBe('android');
  });
  it('sends no such headers when extraHeaders is omitted', async () => {
    await apiClient.post('/api/x', { a: 1 });
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers['x-attestation-token']).toBeUndefined();
  });
});

describe('apiClient error logging hygiene', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('does not console.error on a 401 (expected: session expiry is handled silently upstream)', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ message: 'unauthorized' }),
      headers: { get: () => null },
    });
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Session expired');
    expect(errorSpy).not.toHaveBeenCalledWith('API request failed:', expect.anything());
  });

  it('does not console.error on AbortError (expected: timeouts/unmounts abort in-flight requests)', async () => {
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    fetchMock.mockRejectedValueOnce(abortErr);
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Aborted');
    expect(errorSpy).not.toHaveBeenCalledWith('API request failed:', expect.anything());
  });

  it('still console.errors unexpected failures', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Network request failed');
    expect(errorSpy).toHaveBeenCalledWith('API request failed:', expect.anything());
  });
});

describe('apiClient talks to the active server', () => {
  it('builds every URL from the server store, at the time of the request', async () => {
    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[0][0]).toBe('https://coffeeshop.chat/api/users/me');
    mockServer = B;
    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[1][0]).toBe('https://chat.example.org/api/users/me');
  });
});

describe('sign-in data is kept per server', () => {
  it("a request never carries another server's cookie", async () => {
    mockCookies[A] = { sessionToken: { name: 'sessionToken', value: 'SESSION-ON-A' } };
    mockCookies[B] = { sessionToken: { name: 'sessionToken', value: 'SESSION-ON-B' } };

    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[0][1].headers.Cookie).toBe('sessionToken=SESSION-ON-A');

    mockServer = B;
    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[1][0]).toBe('https://chat.example.org/api/users/me');
    expect(fetchMock.mock.calls[1][1].headers.Cookie).toBe('sessionToken=SESSION-ON-B');
    expect(JSON.stringify(fetchMock.mock.calls[1])).not.toContain('SESSION-ON-A');
    expect((CookieManager.get as jest.Mock).mock.calls.map(c => c[0])).toEqual([A, B]);
  });

  it('each server has its own CSRF token, fetched from that server', async () => {
    mockServer = B; // no token stored for B yet
    fetchMock
      .mockResolvedValueOnce(okResponse({ csrfToken: 'csrf-from-B' })) // GET <B>/api/csrf-token
      .mockResolvedValueOnce(okResponse());
    await apiClient.post('/api/x', { a: 1 });
    expect(fetchMock.mock.calls[0][0]).toBe('https://chat.example.org/api/csrf-token');
    expect(fetchMock.mock.calls[1][1].headers['X-CSRF-Token']).toBe('csrf-from-B');
    expect(mockKeychain).toEqual({
      'csrf_token:coffeeshop.chat': 'csrf-test-token',
      'csrf_token:chat.example.org': 'csrf-from-B',
    });

    mockServer = A;
    await apiClient.post('/api/x', { a: 1 });
    expect(fetchMock.mock.calls[2][0]).toBe('https://coffeeshop.chat/api/x');
    expect(fetchMock.mock.calls[2][1].headers['X-CSRF-Token']).toBe('csrf-test-token');
  });

  it('a reply that arrives after a switch is filed under the server that sent it', async () => {
    let reply!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise(resolve => (reply = resolve)));
    const pending = apiClient.get('/api/users/me'); // sent to A
    // Let the request reach fetch, then switch before the reply comes back.
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
    expect(fetchMock.mock.calls[0][0]).toBe('https://coffeeshop.chat/api/users/me');
    mockServer = B;
    reply(okResponse({ id: 'u1' }, { 'X-CSRF-Token': 'rotated-on-A' }));
    await pending;
    expect(mockKeychain['csrf_token:coffeeshop.chat']).toBe('rotated-on-A');
    expect(mockKeychain['csrf_token:chat.example.org']).toBeUndefined();
  });
});

describe('apiClient.clearSession', () => {
  beforeEach(() => {
    mockCookies[A] = {
      sessionToken: { name: 'sessionToken', value: 'SESSION-ON-A' },
      other: { name: 'other', value: '1' },
    };
    mockCookies[B] = { sessionToken: { name: 'sessionToken', value: 'SESSION-ON-B' } };
    mockKeychain['csrf_token:chat.example.org'] = 'csrf-from-B';
  });

  it("iOS: removes the active server's cookies by name and nothing else", async () => {
    await apiClient.clearSession();
    expect((CookieManager.clearByName as jest.Mock).mock.calls).toEqual([
      [A, 'sessionToken'],
      [A, 'other'],
    ]);
    expect(CookieManager.clearAll).not.toHaveBeenCalled();
    expect(mockKeychain).toEqual({ 'csrf_token:chat.example.org': 'csrf-from-B' });
  });

  it('Android: overwrites each cookie with an expired one (there is no delete-by-name there)', async () => {
    const android = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      await apiClient.clearSession();
    } finally {
      android.restore();
    }
    expect((CookieManager.setFromResponse as jest.Mock).mock.calls).toEqual([
      [A, 'sessionToken=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      [A, 'other=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
    ]);
    expect(CookieManager.clearByName).not.toHaveBeenCalled();
    expect(CookieManager.clearAll).not.toHaveBeenCalled();
  });

  it('forgets the CSRF token it held in memory for that server', async () => {
    await apiClient.post('/api/x', { a: 1 }); // caches A's token in memory
    await apiClient.clearSession();
    expect(await apiClient.getCsrfToken()).toBeNull();
  });

  it("a 401 clears the session of the server that answered, not another server's", async () => {
    mockServer = B;
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ message: 'unauthorized' }),
      headers: { get: () => null },
    });
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Session expired');
    expect((CookieManager.clearByName as jest.Mock).mock.calls).toEqual([[B, 'sessionToken']]);
    expect(mockKeychain).toEqual({ 'csrf_token:coffeeshop.chat': 'csrf-test-token' });
  });
});
```

In `mobile/src/services/tosApi.test.ts`:

Replace:

```ts
jest.mock('./apiClient', () => ({
  API_BASE_URL: 'https://example.test',
}));
```

with:

```ts
jest.mock('./serverStore', () => ({
  getActiveServer: () => 'https://example.test',
}));
```

Replace:

```ts
describe('fetchTos', () => {
  it('GETs {API_BASE_URL}/TOS.md and returns the markdown text', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
```

with:

```ts
describe('fetchTos', () => {
  it("GETs the active server's /TOS.md and returns the markdown text", async () => {
    const mockFetch = jest.fn().mockResolvedValue({
```

In `mobile/src/utils/avatarUrl.test.ts`:

Replace:

```ts
jest.mock('@services/apiClient', () => ({
  API_BASE_URL: 'http://localhost:5001',
}));

import {resolveAvatarUrl} from './avatarUrl';
import {API_BASE_URL} from '@services/apiClient';

describe('resolveAvatarUrl', () => {
  it('passes absolute URLs through untouched', () => {
```

with:

```ts
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => 'http://localhost:5001',
}));

import {resolveAvatarUrl} from './avatarUrl';

describe('resolveAvatarUrl', () => {
  it('passes absolute URLs through untouched', () => {
```

Replace:

```ts
  });
  it('absolutizes the server avatar-proxy path and requests PNG', () => {
    expect(resolveAvatarUrl('/api/avatars/u1/bottts/seed1')).toBe(
      `${API_BASE_URL}/api/avatars/u1/bottts/seed1?format=png`,
    );
```

with:

```ts
  });
  it('absolutizes the avatar-proxy path against the active server and requests PNG', () => {
    expect(resolveAvatarUrl('/api/avatars/u1/bottts/seed1')).toBe(
      'http://localhost:5001/api/avatars/u1/bottts/seed1?format=png',
    );
```

In `mobile/src/components/AvatarTile.test.tsx`:

Replace:

```tsx
// AvatarTile → resolveAvatarUrl → apiClient, whose real module pulls in
// @react-native-cookies/cookies + react-native-keychain (untransformed native
// modules Jest can't parse). Mock the API_BASE_URL boundary the same way
// avatarUrl.test.ts does, so this suite doesn't have to load that chain.
jest.mock('@services/apiClient', () => ({
  API_BASE_URL: 'http://localhost:5001',
}));
```

with:

```tsx
// AvatarTile → resolveAvatarUrl → serverStore. Mock the active-server boundary
// the same way avatarUrl.test.ts does.
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => 'http://localhost:5001',
}));
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/services/apiClient.test.ts src/services/tosApi.test.ts src/utils/avatarUrl.test.ts src/components/AvatarTile.test.tsx`
Expected: FAIL — all four suites. `apiClient` has one shared CSRF slot (`csrfTokens` does not exist) and clears every cookie; `tosApi` and `avatarUrl` still import `API_BASE_URL` from the real `apiClient`, which Jest cannot load.

- [ ] **Step 3: `apiClient` — the server is a parameter, not a field**

What changes, in one sentence each: the constructor and `baseUrl` go; the single `csrfToken` becomes a map keyed by server; every helper takes the server it is working for; `request()` reads the active server **once**, at the start, and uses that value to the end; `clearSession()` clears one server's cookies and token instead of everything.

In `mobile/src/services/apiClient.ts`:

Replace:

```ts
import * as Keychain from 'react-native-keychain';
import {Platform} from 'react-native';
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

class ApiClient {
  private baseUrl: string;
  private csrfToken: string | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  /**
   * Get CSRF token from secure storage
   */
  async getCsrfToken(): Promise<string | null> {
    if (this.csrfToken) {
      return this.csrfToken;
    }
```

with:

```ts
import * as Keychain from 'react-native-keychain';
import {Platform} from 'react-native';
import {getActiveServer} from './serverStore';
import {csrfKeychainService} from '../utils/serverAddress';

/**
 * Talks to the ACTIVE server (services/serverStore.ts). Sign-in data is kept
 * per server and never crosses over: cookies are read and written for one
 * server's URL, and each server has its own CSRF token (Keychain service
 * `csrf_token:<host>`). Every method that touches that data takes the server
 * it is for; left out, it means the active server.
 */
class ApiClient {
  // In-memory copy of each server's CSRF token, keyed by server URL.
  private csrfTokens = new Map<string, string>();

  /**
   * Get CSRF token from secure storage
   */
  async getCsrfToken(server: string = getActiveServer()): Promise<string | null> {
    const cached = this.csrfTokens.get(server);
    if (cached) {
      return cached;
    }
```

Replace:

```ts
      const credentials = await Keychain.getGenericPassword({
        service: 'csrf_token',
      });
      if (credentials) {
        this.csrfToken = credentials.password;
        return this.csrfToken;
      }
```

with:

```ts
      const credentials = await Keychain.getGenericPassword({
        service: csrfKeychainService(server),
      });
      if (credentials) {
        this.csrfTokens.set(server, credentials.password);
        return credentials.password;
      }
```

Replace:

```ts
   */
  async storeCsrfToken(token: string): Promise<void> {
    this.csrfToken = token;
    try {
      await Keychain.setGenericPassword('csrf_token', token, {
        service: 'csrf_token',
      });
```

with:

```ts
   */
  async storeCsrfToken(token: string, server: string = getActiveServer()): Promise<void> {
    this.csrfTokens.set(server, token);
    try {
      await Keychain.setGenericPassword('csrf_token', token, {
        service: csrfKeychainService(server),
      });
```

Replace:

```ts
   */
  async refreshCsrfToken(): Promise<void> {
    try {
      // Get CSRF token from the dedicated endpoint
      const cookieString = await this.getCookieHeader();
      const response = await fetch(`${this.baseUrl}/api/csrf-token`, {
        method: 'GET',
```

with:

```ts
   */
  async refreshCsrfToken(server: string = getActiveServer()): Promise<void> {
    try {
      // Get CSRF token from the dedicated endpoint
      const cookieString = await this.getCookieHeader(server);
      const response = await fetch(`${server}/api/csrf-token`, {
        method: 'GET',
```

Replace:

```ts
        if (data.csrfToken) {
          await this.storeCsrfToken(data.csrfToken);
          console.log('CSRF token refreshed successfully');
```

with:

```ts
        if (data.csrfToken) {
          await this.storeCsrfToken(data.csrfToken, server);
          console.log('CSRF token refreshed successfully');
```

Replace:

```ts
   */
  async getCookieHeader(): Promise<string> {
    try {
      const cookies = await CookieManager.get(this.baseUrl);
      const cookieString = Object.entries(cookies)
```

with:

```ts
   */
  async getCookieHeader(server: string = getActiveServer()): Promise<string> {
    try {
      const cookies = await CookieManager.get(server);
      const cookieString = Object.entries(cookies)
```

Replace:

```ts
   */
  async storeCookiesFromResponse(response: Response): Promise<void> {
    try {
```

with:

```ts
   */
  async storeCookiesFromResponse(response: Response, server: string = getActiveServer()): Promise<void> {
    try {
```

Replace:

```ts
          if (name && value) {
            await CookieManager.set(this.baseUrl, {
              name: name.trim(),
```

with:

```ts
          if (name && value) {
            await CookieManager.set(server, {
              name: name.trim(),
```

Replace:

```ts
      if (csrfToken) {
        await this.storeCsrfToken(csrfToken);
      }
```

with:

```ts
      if (csrfToken) {
        await this.storeCsrfToken(csrfToken, server);
      }
```

Replace:

```ts
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const headers: Record<string, string> = {};
```

with:

```ts
  ): Promise<T> {
    // The server is fixed for the whole request. If the person switches server
    // while this is in flight, the reply's cookies and CSRF token are still
    // filed under the server that sent them.
    const server = getActiveServer();
    const url = `${server}${endpoint}`;
    const headers: Record<string, string> = {};
```

Replace:

```ts
    // CRITICAL: Manually add Cookie header (React Native doesn't do this automatically!)
    const cookieString = await this.getCookieHeader();
    if (cookieString) {
```

with:

```ts
    // CRITICAL: Manually add Cookie header (React Native doesn't do this automatically!)
    const cookieString = await this.getCookieHeader(server);
    if (cookieString) {
```

Replace:

```ts
      !csrfExemptEndpoints.includes(endpoint);

    if (requiresCsrf) {
      let csrfToken = await this.getCsrfToken();

      // If no token, try to refresh
      if (!csrfToken) {
        console.log('No CSRF token available, attempting to refresh...');
        await this.refreshCsrfToken();
        csrfToken = await this.getCsrfToken();
      }
```

with:

```ts
      !csrfExemptEndpoints.includes(endpoint);

    if (requiresCsrf) {
      let csrfToken = await this.getCsrfToken(server);

      // If no token, try to refresh
      if (!csrfToken) {
        console.log('No CSRF token available, attempting to refresh...');
        await this.refreshCsrfToken(server);
        csrfToken = await this.getCsrfToken(server);
      }
```

Replace:

```ts
      });

      // Store cookies from response
      await this.storeCookiesFromResponse(response);

      // Handle non-OK responses
      if (!response.ok) {
```

with:

```ts
      });

      // Store cookies from response
      await this.storeCookiesFromResponse(response, server);

      // Handle non-OK responses
      if (!response.ok) {
```

Replace:

```ts
          // Refresh token and retry once
          await this.refreshCsrfToken();
          const newCsrfToken = await this.getCsrfToken();
          if (newCsrfToken) {
```

with:

```ts
          // Refresh token and retry once
          await this.refreshCsrfToken(server);
          const newCsrfToken = await this.getCsrfToken(server);
          if (newCsrfToken) {
```

Replace:

```ts
            });
            await this.storeCookiesFromResponse(retryResponse);
            if (retryResponse.ok) {
```

with:

```ts
            });
            await this.storeCookiesFromResponse(retryResponse, server);
            if (retryResponse.ok) {
```

Replace:

```ts
        if (response.status === 401) {
          // Clear stored credentials on 401
          await this.clearSession();
          throw new Error('Session expired. Please log in again.');
```

with:

```ts
        if (response.status === 401) {
          // Clear stored credentials on 401 — for the server that said so, no other
          await this.clearSession(server);
          throw new Error('Session expired. Please log in again.');
```

Replace:

```ts
  /**
   * Clear all session data (cookies and CSRF token)
   */
  async clearSession(): Promise<void> {
    try {
      await CookieManager.clearAll();
      await Keychain.resetGenericPassword({service: 'csrf_token'});
      this.csrfToken = null;
    } catch (error) {
      console.error('Failed to clear session:', error);
    }
```

with:

```ts
  /**
   * Clear ONE server's session data (its cookies and its CSRF token). Never
   * CookieManager.clearAll(): that would sign the person out of every server.
   */
  async clearSession(server: string = getActiveServer()): Promise<void> {
    this.csrfTokens.delete(server);
    try {
      await this.clearCookies(server);
    } catch (error) {
      console.error('Failed to clear cookies:', error);
    }
    try {
      await Keychain.resetGenericPassword({service: csrfKeychainService(server)});
    } catch (error) {
      console.error('Failed to clear CSRF token:', error);
    }
  }

  /**
   * Remove every cookie stored for one server's URL. iOS can delete a cookie by
   * name. Android cannot (CookieManager.clearByName rejects there), so each
   * cookie is overwritten with one that has already expired, which removes it.
   */
  private async clearCookies(server: string): Promise<void> {
    const cookies = await CookieManager.get(server);
    for (const name of Object.keys(cookies)) {
      if (Platform.OS === 'ios') {
        await CookieManager.clearByName(server, name);
      } else {
        await CookieManager.setFromResponse(
          server,
          `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
        );
      }
    }
```

Replace:

```ts
// Export singleton instance
export const apiClient = new ApiClient(API_BASE_URL);
export default apiClient;
```

with:

```ts
// Export singleton instance
export const apiClient = new ApiClient();
export default apiClient;
```

Run: `grep -n "baseUrl\|this\.csrfToken\b\|API_BASE_URL\|clearAll" mobile/src/services/apiClient.ts`
Expected: one line only — the comment line `* CookieManager.clearAll(): that would sign the person out of every server.`

- [ ] **Step 4: `tosApi` and `avatarUrl` read the store**

In `mobile/src/services/tosApi.ts`:

Replace:

```ts
import {API_BASE_URL} from './apiClient';

/**
 * Fetch the canonical Terms of Service markdown — the SAME document the web
 * client renders (client/public/TOS.md, served statically at /TOS.md). Plain
 * fetch on purpose: it's a public static asset; no cookies/CSRF semantics.
```

with:

```ts
import {getActiveServer} from './serverStore';

/**
 * Fetch the ACTIVE server's Terms of Service markdown — the SAME document its
 * web client renders (client/public/TOS.md, served statically at /TOS.md). Plain
 * fetch on purpose: it's a public static asset; no cookies/CSRF semantics.
```

Replace:

```ts
export async function fetchTos(): Promise<string> {
  const res = await fetch(`${API_BASE_URL}/TOS.md`);
  if (!res.ok) {
```

with:

```ts
export async function fetchTos(): Promise<string> {
  const res = await fetch(`${getActiveServer()}/TOS.md`);
  if (!res.ok) {
```

In `mobile/src/utils/avatarUrl.ts`:

Replace:

```ts
import {API_BASE_URL} from '@services/apiClient';

/**
```

with:

```ts
import {getActiveServer} from '@services/serverStore';

/**
```

Replace:

```ts
 * Image can neither resolve a host-less URI nor decode SVG, so we absolutize
 * against the API host and ask the proxy for its PNG variant (same style+seed
 * → same avatar identity as web).
```

with:

```ts
 * Image can neither resolve a host-less URI nor decode SVG, so we absolutize
 * against the active server and ask the proxy for its PNG variant (same style+seed
 * → same avatar identity as web).
```

Replace:

```ts
  if (avatarUrl.startsWith('/api/avatars/')) {
    return `${API_BASE_URL}${avatarUrl}?format=png`;
  }
```

with:

```ts
  if (avatarUrl.startsWith('/api/avatars/')) {
    return `${getActiveServer()}${avatarUrl}?format=png`;
  }
```

- [ ] **Step 5: Run the tests, the whole suite, and the type-check**

Run: `cd mobile && npx jest src/services/apiClient.test.ts src/services/tosApi.test.ts src/utils/avatarUrl.test.ts src/components/AvatarTile.test.tsx`
Expected: PASS (13 + 4 + 3 + 4 tests).

Run: `cd mobile && npx jest 2>&1 | grep -E "^FAIL|^Tests:|^Test Suites:" | sort -u && npx tsc --noEmit`
Expected: the only `FAIL` line is `__tests__/App.test.tsx` (this is where the Jest stub from Task 2 earns its keep: the screen suites now reach `serverStore` through `avatarUrl`); `tsc` prints nothing.

Run: `grep -rn "API_BASE_URL" mobile/src mobile/App.tsx`
Expected: lines in `mobile/src/contexts/WebSocketContext.tsx` only (its private copy; Task 5 removes it).

- [ ] **Step 6: Commit**

```bash
git add mobile/src/services/apiClient.ts mobile/src/services/apiClient.test.ts mobile/src/services/tosApi.ts mobile/src/services/tosApi.test.ts mobile/src/utils/avatarUrl.ts mobile/src/utils/avatarUrl.test.ts mobile/src/components/AvatarTile.test.tsx
git commit -m "feat(mobile): apiClient follows the server store; CSRF token and cookies per server"
```

---

### Task 4: The cached user per server, and the one-time move

**Files:**
- Modify: `mobile/src/contexts/UserContext.tsx`, `mobile/src/contexts/UserContext.test.tsx`
- Create: `mobile/src/services/legacySignInMigration.ts`, `mobile/src/services/legacySignInMigration.test.ts`

**Interfaces:**
- Consumes: `getActiveServer` (Task 2); `userStorageKey`, `csrfKeychainService` (Task 1).
- Produces: `migrateLegacySignIn(server: string): Promise<void>` from `@services/legacySignInMigration` — never throws; `UserProvider` reads and writes `user:<host>`.

- [ ] **Step 1: Write the failing tests**

In `mobile/src/contexts/UserContext.test.tsx`:

Replace:

```tsx
  queryClient: {clear: jest.fn()},
}));

import {UserProvider, useUser} from './UserContext';
```

with:

```tsx
  queryClient: {clear: jest.fn()},
}));
let mockServer = 'https://coffeeshop.chat';
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => mockServer,
}));

import {UserProvider, useUser} from './UserContext';
```

Replace:

```tsx
  mockClearSession.mockReset().mockResolvedValue(undefined);
});
```

with:

```tsx
  mockClearSession.mockReset().mockResolvedValue(undefined);
  mockServer = 'https://coffeeshop.chat';
});
```

Replace:

```tsx
    });

    expect(mockGetItem).toHaveBeenCalledWith('user');
    expect(mockGet).toHaveBeenCalledWith(
      '/api/users/me',
```

with:

```tsx
    });

    expect(mockGetItem).toHaveBeenCalledWith('user:coffeeshop.chat');
    expect(mockGet).toHaveBeenCalledWith(
      '/api/users/me',
```

Replace:

```tsx
    expect(latestContext?.user).toEqual(returningUser);
    expect(latestContext?.authReady).toBe(true);
    expect(mockSetItem).toHaveBeenCalledWith('user', JSON.stringify(returningUser));

    await act(async () => tree!.unmount());
```

with:

```tsx
    expect(latestContext?.user).toEqual(returningUser);
    expect(latestContext?.authReady).toBe(true);
    expect(mockSetItem).toHaveBeenCalledWith('user:coffeeshop.chat', JSON.stringify(returningUser));

    await act(async () => tree!.unmount());
  });

  it("reads and writes the cached user under the active server's own key", async () => {
    mockServer = 'https://chat.example.org';
    let tree: renderer.ReactTestRenderer;

    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetItem).toHaveBeenCalledWith('user:chat.example.org');
    expect(mockSetItem).toHaveBeenCalledWith('user:chat.example.org', JSON.stringify(returningUser));
    const touched = [...mockGetItem.mock.calls, ...mockSetItem.mock.calls, ...mockRemoveItem.mock.calls].map(c => c[0]);
    expect(touched).not.toContain('user');
    expect(touched).not.toContain('user:coffeeshop.chat');

    await act(async () => tree!.unmount());
  });

  it("signing out removes only the active server's cached user", async () => {
    mockServer = 'https://chat.example.org';
    let tree: renderer.ReactTestRenderer;

    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    mockRemoveItem.mockClear();

    await act(async () => {
      await latestContext!.logout();
    });

    expect(latestContext?.user).toBeNull();
    expect(mockClearSession).toHaveBeenCalledTimes(1);
    expect(mockRemoveItem.mock.calls.map(c => c[0])).toEqual(
      expect.arrayContaining(['user:chat.example.org']),
    );
    expect(mockRemoveItem.mock.calls.map(c => c[0])).not.toContain('user:coffeeshop.chat');

    await act(async () => tree!.unmount());
```

Create `mobile/src/services/legacySignInMigration.test.ts`:

```ts
const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
    setItem: jest.fn((k: string, v: string) => {
      mockStore.set(k, v);
      return Promise.resolve();
    }),
    removeItem: jest.fn((k: string) => {
      mockStore.delete(k);
      return Promise.resolve();
    }),
  },
}));
const mockKeychain: Record<string, string> = {};
let mockKeychainBroken = false;
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async ({service}: {service: string}) => {
    if (mockKeychainBroken) {
      throw new Error('keystore unavailable');
    }
    return service in mockKeychain ? {password: mockKeychain[service]} : false;
  }),
  setGenericPassword: jest.fn(async (_user: string, password: string, {service}: {service: string}) => {
    mockKeychain[service] = password;
    return true;
  }),
  resetGenericPassword: jest.fn(async ({service}: {service: string}) => {
    delete mockKeychain[service];
    return true;
  }),
}));

import {migrateLegacySignIn} from './legacySignInMigration';

const SERVER = 'https://coffeeshop.chat';
const cachedUser = JSON.stringify({id: 'u1', username: 'returning_user', interests: ['Coffee']});

beforeEach(() => {
  mockStore.clear();
  for (const key of Object.keys(mockKeychain)) {
    delete mockKeychain[key];
  }
  mockKeychainBroken = false;
});

describe('migrateLegacySignIn', () => {
  it("moves the old version's cached user and CSRF token to that server's keys", async () => {
    mockStore.set('user', cachedUser);
    mockKeychain.csrf_token = 'old-csrf';

    await migrateLegacySignIn(SERVER);

    expect(mockStore.get('user:coffeeshop.chat')).toBe(cachedUser);
    expect(mockStore.has('user')).toBe(false);
    expect(mockKeychain).toEqual({'csrf_token:coffeeshop.chat': 'old-csrf'});
    expect(mockStore.get('@signin_per_server_v1')).toBe('1');
  });

  it('a fresh install has nothing to move and is only marked done', async () => {
    await migrateLegacySignIn(SERVER);
    expect([...mockStore.keys()]).toEqual(['@signin_per_server_v1']);
    expect(mockKeychain).toEqual({});
  });

  it('runs once: a later launch never touches the per-server data again', async () => {
    await migrateLegacySignIn(SERVER);
    // Signed in since, and something (a downgrade, a restore) left a stale old-style value behind.
    mockStore.set('user:coffeeshop.chat', cachedUser);
    mockStore.set('user', JSON.stringify({id: 'stale'}));
    mockKeychain.csrf_token = 'stale-csrf';
    mockKeychain['csrf_token:coffeeshop.chat'] = 'current-csrf';

    await migrateLegacySignIn(SERVER);

    expect(mockStore.get('user:coffeeshop.chat')).toBe(cachedUser);
    expect(mockKeychain['csrf_token:coffeeshop.chat']).toBe('current-csrf');
  });

  it('never throws, and tries again next launch if it could not finish', async () => {
    mockStore.set('user', cachedUser);
    mockKeychainBroken = true;
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(migrateLegacySignIn(SERVER)).resolves.toBeUndefined();
    } finally {
      errors.mockRestore();
    }
    expect(mockStore.has('@signin_per_server_v1')).toBe(false);
    // The cached user was already moved; the retry finishes the rest.
    mockKeychainBroken = false;
    mockKeychain.csrf_token = 'old-csrf';
    await migrateLegacySignIn(SERVER);
    expect(mockStore.get('user:coffeeshop.chat')).toBe(cachedUser);
    expect(mockKeychain).toEqual({'csrf_token:coffeeshop.chat': 'old-csrf'});
    expect(mockStore.get('@signin_per_server_v1')).toBe('1');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/contexts/UserContext.test.tsx src/services/legacySignInMigration.test.ts`
Expected: FAIL — `UserProvider` still uses the key `user`; cannot find module `./legacySignInMigration`.

- [ ] **Step 3: `UserProvider` uses the active server's key**

In `mobile/src/contexts/UserContext.tsx`:

Replace:

```tsx
import apiClient from '@services/apiClient';
import {queryClient} from '@services/queryClient';

interface UserContextType {
```

with:

```tsx
import apiClient from '@services/apiClient';
import {queryClient} from '@services/queryClient';
import {getActiveServer} from '@services/serverStore';
import {userStorageKey} from '@utils/serverAddress';

interface UserContextType {
```

Replace:

```tsx
  const [authReady, setAuthReady] = useState(false);
  const [storageReady, setStorageReady] = useState(false);

  // Load user from AsyncStorage on mount
```

with:

```tsx
  const [authReady, setAuthReady] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  // Each server's cached user lives under its own key (`user:<host>`). The key
  // is fixed for this provider's lifetime: ServerProvider remounts everything
  // below it when the server changes, so a new server gets a new provider.
  const [userKey] = useState(() => userStorageKey(getActiveServer()));

  // Load user from AsyncStorage on mount
```

Replace:

```tsx
      try {
        const savedUser = await AsyncStorage.getItem('user');
        if (active && savedUser) {
```

with:

```tsx
      try {
        const savedUser = await AsyncStorage.getItem(userKey);
        if (active && savedUser) {
```

Replace:

```tsx
        console.error('Failed to load user from storage:', error);
        await AsyncStorage.removeItem('user');
      } finally {
```

with:

```tsx
        console.error('Failed to load user from storage:', error);
        await AsyncStorage.removeItem(userKey);
      } finally {
```

Replace:

```tsx
      active = false;
    };
  }, []);

  // Validate the cookie after storage hydration, including when no user was cached.
```

with:

```tsx
      active = false;
    };
  }, [userKey]);

  // Validate the cookie after storage hydration, including when no user was cached.
```

Replace:

```tsx
          }
          AsyncStorage.removeItem('user').catch((cleanupError) => {
            console.error('Failed to clear cached user:', cleanupError);
```

with:

```tsx
          }
          AsyncStorage.removeItem(userKey).catch((cleanupError) => {
            console.error('Failed to clear cached user:', cleanupError);
```

Replace:

```tsx
      controller.abort();
    };
  }, [storageReady]);

  // Save user to AsyncStorage when it changes
```

with:

```tsx
      controller.abort();
    };
  }, [storageReady, userKey]);

  // Save user to AsyncStorage when it changes
```

Replace:

```tsx
        if (user) {
          await AsyncStorage.setItem('user', JSON.stringify(user));
        } else {
          await AsyncStorage.removeItem('user');
        }
```

with:

```tsx
        if (user) {
          await AsyncStorage.setItem(userKey, JSON.stringify(user));
        } else {
          await AsyncStorage.removeItem(userKey);
        }
```

Replace:

```tsx
    };

    saveUserToStorage();
  }, [storageReady, user]);

  // Wrapper for setUser that also updates CSRF token if needed
  const setUser = async (newUser: UserWithInterests | null) => {
```

with:

```tsx
    };

    saveUserToStorage();
  }, [storageReady, user, userKey]);

  // Wrapper for setUser that also updates CSRF token if needed
  const setUser = async (newUser: UserWithInterests | null) => {
```

Replace:

```tsx
    setCsrfTokenState(null);
    await AsyncStorage.removeItem('user');
    await apiClient.clearSession();
```

with:

```tsx
    setCsrfTokenState(null);
    await AsyncStorage.removeItem(userKey);
    await apiClient.clearSession();
```

Run: `grep -n "'user'" mobile/src/contexts/UserContext.tsx`
Expected: no output.

- [ ] **Step 4: Write the one-time move**

Create `mobile/src/services/legacySignInMigration.ts`:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import {csrfKeychainService, userStorageKey} from '../utils/serverAddress';

const DONE_KEY = '@signin_per_server_v1';
const LEGACY_USER_KEY = 'user';
const LEGACY_CSRF_SERVICE = 'csrf_token';

/**
 * One-time move, on the first run of a version that keeps sign-in data per
 * server. Earlier versions stored one cached user (AsyncStorage `user`) and one
 * CSRF token (Keychain service `csrf_token`), both for the only server they
 * knew. They are moved to that server's keys, so nobody is signed out by the
 * update. `server` is the server the old version talked to: DEFAULT_SERVER.
 *
 * The session cookie itself needs no move — the cookie store already keeps it
 * per host. Never throws: if anything fails the marker is not written and the
 * next launch tries again; the worst case in between is one extra
 * /api/users/me and CSRF fetch.
 */
export async function migrateLegacySignIn(server: string): Promise<void> {
  try {
    if (await AsyncStorage.getItem(DONE_KEY)) {
      return;
    }
    const user = await AsyncStorage.getItem(LEGACY_USER_KEY);
    if (user !== null) {
      await AsyncStorage.setItem(userStorageKey(server), user);
      await AsyncStorage.removeItem(LEGACY_USER_KEY);
    }
    const csrf = await Keychain.getGenericPassword({service: LEGACY_CSRF_SERVICE});
    if (csrf) {
      await Keychain.setGenericPassword('csrf_token', csrf.password, {
        service: csrfKeychainService(server),
      });
      await Keychain.resetGenericPassword({service: LEGACY_CSRF_SERVICE});
    }
    await AsyncStorage.setItem(DONE_KEY, '1');
  } catch (error) {
    console.error('Failed to move sign-in data to per-server keys:', error);
  }
}
```

(Task 5 calls it at start-up.)

- [ ] **Step 5: Run tests and type-check**

Run: `cd mobile && npx jest src/contexts/UserContext.test.tsx src/services/legacySignInMigration.test.ts && npx tsc --noEmit`
Expected: PASS (3 + 4 tests); `tsc` prints nothing.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/contexts/UserContext.tsx mobile/src/contexts/UserContext.test.tsx mobile/src/services/legacySignInMigration.ts mobile/src/services/legacySignInMigration.test.ts
git commit -m "feat(mobile): cached user per server; one-time move of the old sign-in keys"
```

---

### Task 5: `ServerProvider`, the switch, and the WebSocket

**Files:**
- Create: `mobile/src/contexts/ServerContext.tsx`, `mobile/src/contexts/ServerContext.test.tsx`
- Modify: `mobile/App.tsx`
- Modify: `mobile/src/contexts/WebSocketContext.tsx`, `mobile/src/contexts/WebSocketContext.test.tsx`
- Modify: `mobile/src/services/inviteApi.ts`, `mobile/src/services/inviteApi.test.ts`, `mobile/src/services/joinApi.ts` (comment)

**Interfaces:**
- Consumes: `DEFAULT_SERVER`, `getActiveServer`, `loadServerStore`, `setActiveServer` (Task 2); `migrateLegacySignIn` (Task 4); `webSocketUrl` (Task 1); `joinApi.clearPolicyCache()`, `clearAttestationCache()` (`services/attestation.ts`), `queryClient` (existing).
- Produces:
  - from `@contexts/ServerContext`: `ServerProvider`, `useServer(): {server: string; isDefault: boolean; switchServer: (url: string, info?: ServerInfo) => Promise<void>}`
  - `inviteApi.clearRequiredCache(): void`

How a switch works: `switchServer` saves the new choice, drops every cache that holds something learned from the old server, and changes the provider's state. The provider renders its children under `<React.Fragment key={server}>`, so React unmounts `UserProvider`, `NotificationProvider`, `WebSocketProvider` and the navigator and mounts new ones. The new `UserProvider` reads `user:<new host>` and asks the new server who is signed in: with a session it goes straight into the app, without one it shows the welcome screen. The old server's cookie, CSRF token and cached user stay where they are.

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/contexts/ServerContext.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
    setItem: jest.fn((k: string, v: string) => {
      mockStore.set(k, v);
      return Promise.resolve();
    }),
    removeItem: jest.fn((k: string) => {
      mockStore.delete(k);
      return Promise.resolve();
    }),
  },
}));
const mockGet = jest.fn();
const mockClearSession = jest.fn();
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    clearSession: (...args: unknown[]) => mockClearSession(...args),
    post: jest.fn(),
    refreshCsrfToken: jest.fn(),
    getCsrfToken: jest.fn(),
    storeCsrfToken: jest.fn(),
  },
}));
const mockQueryClear = jest.fn();
jest.mock('@services/queryClient', () => ({queryClient: {clear: () => mockQueryClear()}}));
const mockClearPolicyCache = jest.fn();
jest.mock('@services/joinApi', () => ({joinApi: {clearPolicyCache: () => mockClearPolicyCache()}}));
const mockClearRequiredCache = jest.fn();
jest.mock('@services/inviteApi', () => ({inviteApi: {clearRequiredCache: () => mockClearRequiredCache()}}));
const mockClearAttestationCache = jest.fn();
jest.mock('@services/attestation', () => ({clearAttestationCache: () => mockClearAttestationCache()}));
const mockMigrate = jest.fn();
jest.mock('@services/legacySignInMigration', () => ({
  migrateLegacySignIn: (...args: unknown[]) => mockMigrate(...args),
}));

import {ServerProvider, useServer} from './ServerContext';
import {UserProvider, useUser} from './UserContext';
import {DEFAULT_SERVER, getActiveServer, loadServerStore} from '@services/serverStore';

const OTHER = 'https://chat.example.org';
const userOnDefault = {id: 'a1', username: 'on_default', interests: ['Coffee']};

let probe: {server: ReturnType<typeof useServer>; user: ReturnType<typeof useUser>} | undefined;
let mounts = 0;
function Probe() {
  probe = {server: useServer(), user: useUser()};
  React.useEffect(() => {
    mounts += 1;
  }, []);
  return null;
}

let tree: renderer.ReactTestRenderer | undefined;
const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};
const mount = async () => {
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <ServerProvider>
          <UserProvider>
            <Probe />
          </UserProvider>
        </ServerProvider>
      </PaperProvider>,
    );
  });
  await settle();
};

let clearedSessionsOn: string[] = [];

beforeEach(async () => {
  mockStore.clear();
  await loadServerStore(); // back to the default server
  probe = undefined;
  mounts = 0;
  clearedSessionsOn = [];
  jest.clearAllMocks();
  mockMigrate.mockResolvedValue(undefined);
  // Signed in on the default server; no session anywhere else.
  mockGet.mockImplementation(async () => {
    if (getActiveServer() === DEFAULT_SERVER) {
      return userOnDefault;
    }
    throw new Error('Session expired. Please log in again.');
  });
  mockClearSession.mockImplementation(async () => {
    clearedSessionsOn.push(getActiveServer());
  });
});

afterEach(async () => {
  if (tree) {
    await act(async () => tree!.unmount());
    tree = undefined;
  }
});

describe('ServerProvider start-up', () => {
  it('reads the saved server before anything below it renders, and runs the one-time migration', async () => {
    mockStore.set('@active_server', OTHER);
    await mount();
    expect(probe?.server.server).toBe(OTHER);
    expect(probe?.server.isDefault).toBe(false);
    expect(mockMigrate).toHaveBeenCalledWith(DEFAULT_SERVER);
    // The first request already went to the saved server.
    expect(clearedSessionsOn).toEqual([OTHER]);
  });

  it('starts on the default server when nothing is saved', async () => {
    await mount();
    expect(probe?.server.server).toBe(DEFAULT_SERVER);
    expect(probe?.server.isDefault).toBe(true);
    expect(probe?.user.user).toEqual(userOnDefault);
  });
});

describe('switchServer', () => {
  it("clears what is in memory and keeps the other server's stored sign-in", async () => {
    await mount();
    expect(probe?.user.user).toEqual(userOnDefault);
    expect(mockStore.get('user:coffeeshop.chat')).toBe(JSON.stringify(userOnDefault));
    expect(mounts).toBe(1);

    await act(async () => {
      await probe!.server.switchServer(OTHER);
    });
    await settle();

    // Now on the other server, with nothing carried over…
    expect(probe?.server.server).toBe(OTHER);
    expect(getActiveServer()).toBe(OTHER);
    expect(probe?.user.user).toBeNull();
    expect(probe?.user.authReady).toBe(true);
    expect(mounts).toBe(2); // everything below the provider was mounted afresh
    expect(mockClearPolicyCache).toHaveBeenCalledTimes(1);
    expect(mockClearRequiredCache).toHaveBeenCalledTimes(1);
    expect(mockClearAttestationCache).toHaveBeenCalledTimes(1);
    expect(mockQueryClear).toHaveBeenCalledTimes(1);

    // …and the default server's sign-in untouched on the device.
    expect(mockStore.get('user:coffeeshop.chat')).toBe(JSON.stringify(userOnDefault));
    expect(mockStore.has('user:chat.example.org')).toBe(false);
    expect(clearedSessionsOn).toEqual([OTHER]); // only the server that said "no session"

    // Switching back goes straight in: the session for that server is still there.
    await act(async () => {
      await probe!.server.switchServer(DEFAULT_SERVER);
    });
    await settle();
    expect(probe?.server.isDefault).toBe(true);
    expect(probe?.user.user).toEqual(userOnDefault);
    expect(mounts).toBe(3);
  });

  it('does nothing when asked for the server it is already on', async () => {
    await mount();
    await act(async () => {
      await probe!.server.switchServer(DEFAULT_SERVER);
    });
    await settle();
    expect(mounts).toBe(1);
    expect(mockQueryClear).not.toHaveBeenCalled();
    expect(mockClearPolicyCache).not.toHaveBeenCalled();
  });
});
```

In `mobile/src/contexts/WebSocketContext.test.tsx`:

Replace:

```tsx
  Platform: {OS: 'ios'},
}));
```

with:

```tsx
  Platform: {OS: 'ios'},
}));

let mockServer = 'https://coffeeshop.chat';
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => mockServer,
}));
```

Replace:

```tsx
  mockCookieGet.mockReset().mockResolvedValue({sessionToken: {value: 'tok'}});
  jest.spyOn(console, 'log').mockImplementation(() => {});
```

with:

```tsx
  mockCookieGet.mockReset().mockResolvedValue({sessionToken: {value: 'tok'}});
  mockServer = 'https://coffeeshop.chat';
  jest.spyOn(console, 'log').mockImplementation(() => {});
```

Replace:

```tsx
  jest.restoreAllMocks();
});
```

with:

```tsx
  jest.restoreAllMocks();
});

describe('WebSocketContext uses the active server', () => {
  it("opens that server's socket with that server's session token", async () => {
    await mount();
    expect(mockCookieGet).toHaveBeenCalledWith('https://coffeeshop.chat');
    expect(last().url).toBe('wss://coffeeshop.chat/ws?token=tok');
  });

  it('follows the server store to another server', async () => {
    mockServer = 'https://chat.example.org:8443';
    await mount();
    expect(mockCookieGet).toHaveBeenCalledWith('https://chat.example.org:8443');
    expect(last().url).toBe('wss://chat.example.org:8443/ws?token=tok');
  });
});
```

In `mobile/src/services/inviteApi.test.ts`:

Replace:

```ts
    expect(await fresh.inviteApi.requiredCached()).toBe(true);
  });
});
```

with:

```ts
    expect(await fresh.inviteApi.requiredCached()).toBe(true);
  });
  it('asks again once the cache is dropped (a switch to a different server)', async () => {
    inviteApi.clearRequiredCache();
    mockGet.mockResolvedValue({required: false});
    expect(await inviteApi.requiredCached()).toBe(false);
    expect(await inviteApi.requiredCached()).toBe(false);
    expect(mockGet).toHaveBeenCalledTimes(1);

    inviteApi.clearRequiredCache();
    mockGet.mockResolvedValue({required: true});
    expect(await inviteApi.requiredCached()).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/contexts/ServerContext.test.tsx src/contexts/WebSocketContext.test.tsx src/services/inviteApi.test.ts`
Expected: FAIL — cannot find module `./ServerContext`; the socket URL is not built from the mocked store (`follows the server store to another server` fails); `inviteApi.clearRequiredCache` is not a function.

- [ ] **Step 3: Caches that a switch must drop**

In `mobile/src/services/inviteApi.ts`:

Replace:

```ts
}

/**
 * Read-only validity check (no consume). Only a definitive server answer
```

with:

```ts
}

/** Drop the cached answer (tests; and a switch to a different server). */
function clearRequiredCache(): void {
  requiredPromise = null;
}

/**
 * Read-only validity check (no consume). Only a definitive server answer
```

Replace:

```ts
}

export const inviteApi = {required, requiredCached, validate, request};
```

with:

```ts
}

export const inviteApi = {required, requiredCached, clearRequiredCache, validate, request};
```

In `mobile/src/services/joinApi.ts`:

Replace:

```ts
}

/** Drop the cached rule (tests; and any future switch to a different server). */
function clearPolicyCache(): void {
  policyPromise = null;
```

with:

```ts
}

/** Drop the cached rule (tests; a refused sign-up; and ServerProvider on a switch of server). */
function clearPolicyCache(): void {
  policyPromise = null;
```

- [ ] **Step 4: Write `ServerProvider`**

Create `mobile/src/contexts/ServerContext.tsx`:

```tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from 'react';
import {View, StyleSheet} from 'react-native';
import type {ServerInfo} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {
  DEFAULT_SERVER,
  getActiveServer,
  loadServerStore,
  setActiveServer,
} from '@services/serverStore';
import {migrateLegacySignIn} from '@services/legacySignInMigration';
import {joinApi} from '@services/joinApi';
import {inviteApi} from '@services/inviteApi';
import {clearAttestationCache} from '@services/attestation';
import {queryClient} from '@services/queryClient';

interface ServerContextType {
  /** The server the app is talking to, as `https://host[:port]`. */
  server: string;
  /** True when that is the server this build ships with. */
  isDefault: boolean;
  /**
   * Switch to another server (an address already normalised and checked). The
   * old server's sign-in stays on the device; everything held in memory for it
   * is dropped. Pass the server's info when it was just fetched.
   */
  switchServer: (url: string, info?: ServerInfo) => Promise<void>;
}

const ServerContext = createContext<ServerContextType | undefined>(undefined);

/**
 * Loads the server choice before anything below it renders, and owns the
 * switch. Everything below is keyed by the server: switching unmounts the user,
 * the socket, notifications and navigation, and mounts them fresh for the new
 * server — so no state from one server can show up on another.
 */
export function ServerProvider({children}: {children: ReactNode}) {
  const theme = useAppTheme();
  const [server, setServer] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadServerStore();
      // Versions before per-server sign-in talked to the default server only.
      await migrateLegacySignIn(DEFAULT_SERVER);
      if (!cancelled) {
        setServer(getActiveServer());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const switchServer = useCallback(async (url: string, info?: ServerInfo) => {
    if (url === getActiveServer()) {
      return;
    }
    await setActiveServer(url, info);
    // Nothing learned from one server may be shown or sent on another.
    joinApi.clearPolicyCache();
    inviteApi.clearRequiredCache();
    clearAttestationCache();
    queryClient.clear();
    setServer(url);
  }, []);

  if (!server) {
    // The saved choice is read before the first request is made.
    return <View style={[styles.fill, {backgroundColor: theme.colors.background}]} />;
  }

  return (
    <ServerContext.Provider value={{server, isDefault: server === DEFAULT_SERVER, switchServer}}>
      <React.Fragment key={server}>{children}</React.Fragment>
    </ServerContext.Provider>
  );
}

export function useServer() {
  const context = useContext(ServerContext);
  if (context === undefined) {
    throw new Error('useServer must be used within a ServerProvider');
  }
  return context;
}

const styles = StyleSheet.create({
  fill: {flex: 1},
});

export default ServerContext;
```

- [ ] **Step 5: `App.tsx` waits for it**

In `mobile/App.tsx`:

Replace:

```tsx
import {ThemeProvider, useThemeContext} from '@contexts/ThemeContext';
import {UserProvider} from '@contexts/UserContext';
```

with:

```tsx
import {ThemeProvider, useThemeContext} from '@contexts/ThemeContext';
import {ServerProvider} from '@contexts/ServerContext';
import {UserProvider} from '@contexts/UserContext';
```

Replace:

```tsx
    <PaperProvider theme={theme}>
      <UserProvider>
        <NotificationProvider>
          <WebSocketProvider>
            <StatusBar
              barStyle={isDarkMode ? 'light-content' : 'dark-content'}
              backgroundColor={theme.colors.background}
            />
            <AppNavigator />
          </WebSocketProvider>
        </NotificationProvider>
      </UserProvider>
    </PaperProvider>
```

with:

```tsx
    <PaperProvider theme={theme}>
      {/* Waits for the saved server choice, and remounts everything below when it changes. */}
      <ServerProvider>
        <UserProvider>
          <NotificationProvider>
            <WebSocketProvider>
              <StatusBar
                barStyle={isDarkMode ? 'light-content' : 'dark-content'}
                backgroundColor={theme.colors.background}
              />
              <AppNavigator />
            </WebSocketProvider>
          </NotificationProvider>
        </UserProvider>
      </ServerProvider>
    </PaperProvider>
```

`ServerProvider` sits inside `PaperProvider` (it uses the theme for its blank loading view) and outside `UserProvider` (which makes the first request).

- [ ] **Step 6: The WebSocket follows the store**

In `mobile/src/contexts/WebSocketContext.tsx`:

Replace:

```tsx
} from 'react';
import {AppState, Platform} from 'react-native';
import CookieManager from '@react-native-cookies/cookies';
```

with:

```tsx
} from 'react';
import {AppState} from 'react-native';
import CookieManager from '@react-native-cookies/cookies';
```

Replace:

```tsx
import type {Message, User} from '@shared/schema';
import {USE_PRODUCTION_SERVER, DEV_SERVER_PORT} from '../config/devServer';
import {shouldReconnectOnForeground} from '@utils/websocketReconnect';

// API base URL for cookie retrieval (must match apiClient)
const getDevBaseUrl = () => {
  if (Platform.OS === 'android') {
    return `http://10.0.2.2:${DEV_SERVER_PORT}`;
  }
  return `http://localhost:${DEV_SERVER_PORT}`;
};

const API_BASE_URL =
  __DEV__ && !USE_PRODUCTION_SERVER ? getDevBaseUrl() : 'https://coffeeshop.chat';

interface WebSocketContextType {
```

with:

```tsx
import type {Message, User} from '@shared/schema';
import {shouldReconnectOnForeground} from '@utils/websocketReconnect';
import {getActiveServer} from '@services/serverStore';
import {webSocketUrl} from '@utils/serverAddress';

interface WebSocketContextType {
```

Replace:

```tsx
  /**
   * Get session token from cookies
   */
  const getSessionToken = async (): Promise<string | null> => {
    try {
      const cookies = await CookieManager.get(API_BASE_URL);
      if (cookies.sessionToken) {
```

with:

```tsx
  /**
   * Get one server's session token from its cookies
   */
  const getSessionToken = async (server: string): Promise<string | null> => {
    try {
      const cookies = await CookieManager.get(server);
      if (cookies.sessionToken) {
```

Replace:

```tsx
        // Get session token from cookies for WebSocket authentication
        // React Native WebSocket doesn't support custom headers, so we pass token via query param
        const sessionToken = await getSessionToken();

        // The effect may have torn down during the async cookie read; bail
```

with:

```tsx
        // Get session token from cookies for WebSocket authentication
        // React Native WebSocket doesn't support custom headers, so we pass token via query param
        // The address comes from the server store. This provider sits below
        // ServerProvider, which remounts it on a switch: the old server's socket
        // is closed by this effect's cleanup and a new one opens here.
        const server = getActiveServer();
        const sessionToken = await getSessionToken(server);

        // The effect may have torn down during the async cookie read; bail
```

Replace:

```tsx
        // Build WebSocket URL with token as query parameter
        // React Native WebSocket doesn't support custom headers, so we pass token in URL
        const getDevWsUrl = () => {
          if (Platform.OS === 'android') {
            return `ws://10.0.2.2:${DEV_SERVER_PORT}/ws`;
          }
          return `ws://localhost:${DEV_SERVER_PORT}/ws`;
        };
        const baseWsUrl =
          __DEV__ && !USE_PRODUCTION_SERVER ? getDevWsUrl() : 'wss://coffeeshop.chat/ws';

        const wsUrl = `${baseWsUrl}?token=${encodeURIComponent(sessionToken)}`;

        console.log('Connecting to WebSocket...');
```

with:

```tsx
        // Build WebSocket URL with token as query parameter
        // React Native WebSocket doesn't support custom headers, so we pass token in URL
        const wsUrl = `${webSocketUrl(server)}?token=${encodeURIComponent(sessionToken)}`;

        console.log('Connecting to WebSocket...');
```

The spec says the socket "reconnects on a switch". It does so by being remounted: `WebSocketProvider` is below `ServerProvider`, so a switch runs this effect's cleanup (which closes the socket) and a fresh provider connects to the new server once someone is signed in there.

- [ ] **Step 7: Run tests, type-check, lint**

Run: `cd mobile && npx jest src/contexts src/services/inviteApi.test.ts && npx tsc --noEmit && npm run lint`
Expected: PASS (ServerContext 4, UserContext 3, WebSocketContext 17, inviteApi 11); `tsc` prints nothing; lint exits 0 (warnings allowed).

Run: `grep -rn "config/devServer\|API_BASE_URL" mobile/src mobile/App.tsx | grep -v "\.test\."`
Expected: two lines, both in `mobile/src/services/serverStore.ts` (the import, and a comment that names the file).

- [ ] **Step 8: Commit**

```bash
git add mobile/src/contexts/ServerContext.tsx mobile/src/contexts/ServerContext.test.tsx mobile/App.tsx mobile/src/contexts/WebSocketContext.tsx mobile/src/contexts/WebSocketContext.test.tsx mobile/src/services/inviteApi.ts mobile/src/services/inviteApi.test.ts mobile/src/services/joinApi.ts
git commit -m "feat(mobile): ServerProvider loads the server before the first request and owns the switch"
```

---

### Task 6: Links belong to one server

**Files:**
- Modify: `mobile/src/utils/parseDeepLink.ts`, `mobile/src/utils/parseDeepLink.test.ts`
- Modify: `mobile/src/utils/deepLinkHandler.ts`, `mobile/src/utils/deepLinkHandler.test.ts`
- Modify: `mobile/src/navigation/AppNavigator.tsx` (`DeepLinkHandler`, ~line 205)

**Interfaces:**
- Consumes: `getActiveServer` (Task 2).
- Produces: `parseDeepLink(url: string, activeServer?: string): DeepLinkData`, where `DeepLinkData.type` gains `'other-server'` and `DeepLinkData.host?: string`. `setupDeepLinkListener` keeps its signature and now acts on the link that launched the app only once per app run.

The spec asks that verification links for the active server's host be accepted too. This task goes one step further, for the reason in spec §4: the token in a login link is a credential for the server that issued it. Today's code would take an official-server link opened while the app is on another server and send its token to that other server. So an https link is acted on **only** when its host is the active server; any other link comes back as `other-server`, with no token, and the app says which server it is for.

- [ ] **Step 1: Write the failing tests**

In `mobile/src/utils/parseDeepLink.test.ts`:

Replace:

```ts
    });
    it('returns null for a foreign host', () => {
      expect(parseDeepLink('https://evil.example.com/verify-email/x')).toEqual({type: null, token: null});
    });
```

with:

```ts
    });
    it('returns null for an unknown path on any host', () => {
      expect(parseDeepLink('https://evil.example.com/feed')).toEqual({type: null, token: null});
    });
```

Replace:

```ts
  });
});
```

with:

```ts
  });

  describe('links belong to one server', () => {
    const OTHER = 'https://chat.example.org';

    it("accepts the active server's links, whichever server that is", () => {
      expect(parseDeepLink('https://chat.example.org/magic-link/t1', OTHER)).toEqual({
        type: 'magic-link',
        token: 't1',
      });
      expect(parseDeepLink('https://www.chat.example.org/verify-email/t2', OTHER)).toEqual({
        type: 'verify',
        token: 't2',
      });
      expect(parseDeepLink('https://chat.example.org:8443/reset-password/t3', 'https://chat.example.org:8443')).toEqual({
        type: 'password-reset',
        token: 't3',
      });
    });

    it("NEVER hands over a token from a link for a different server", () => {
      // The official server's login link, opened while the app is on another server.
      expect(parseDeepLink('https://coffeeshop.chat/magic-link/SECRET', OTHER)).toEqual({
        type: 'other-server',
        token: null,
        host: 'coffeeshop.chat',
      });
      // And the other way round.
      expect(parseDeepLink('https://chat.example.org/magic-link/SECRET')).toEqual({
        type: 'other-server',
        token: null,
        host: 'chat.example.org',
      });
    });

    it('is not fooled by a host that merely starts with the active one', () => {
      expect(parseDeepLink('https://coffeeshop.chat.evil.example/magic-link/SECRET')).toEqual({
        type: 'other-server',
        token: null,
        host: 'coffeeshop.chat.evil.example',
      });
    });

    it('custom-scheme links carry no host and are for the active server', () => {
      expect(parseDeepLink('coffeeshop://magic-link/t4', OTHER)).toEqual({type: 'magic-link', token: 't4'});
    });
  });
});
```

In `mobile/src/utils/deepLinkHandler.test.ts`:

Replace:

```ts
}));

import {
  handleMagicLinkLogin,
```

with:

```ts
}));

import {Linking} from 'react-native';
import {
  handleMagicLinkLogin,
```

Replace:

```ts
  parseDeepLink,
} from './deepLinkHandler';
```

with:

```ts
  parseDeepLink,
  setupDeepLinkListener,
} from './deepLinkHandler';
```

Replace:

```ts
    expect(mockGet).toHaveBeenCalledWith('/api/users/verify-email/vtok');
  });
});
```

with:

```ts
    expect(mockGet).toHaveBeenCalledWith('/api/users/verify-email/vtok');
  });
});

describe('setupDeepLinkListener', () => {
  it('acts on the link that launched the app once per app run, however often it is set up', async () => {
    const getInitialURL = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('coffeeshop://magic-link/AbC123');
    const addEventListener = jest
      .spyOn(Linking, 'addEventListener')
      .mockReturnValue({remove: jest.fn()} as unknown as ReturnType<typeof Linking.addEventListener>);
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await Promise.resolve();
      }
    };
    try {
      const first = jest.fn();
      const stopFirst = setupDeepLinkListener(first);
      await settle();
      expect(first).toHaveBeenCalledWith({type: 'magic-link', token: 'AbC123'});

      // The navigator is mounted again (a switch of server): same launch link, no second run.
      stopFirst();
      const second = jest.fn();
      setupDeepLinkListener(second);
      await settle();
      expect(second).not.toHaveBeenCalled();
      expect(getInitialURL).toHaveBeenCalledTimes(1);

      // Links that arrive while the app is open still reach the newest listener.
      expect(addEventListener).toHaveBeenCalledTimes(2);
      const onUrl = addEventListener.mock.calls[1][1] as (event: {url: string}) => void;
      onUrl({url: 'coffeeshop://verify-email/tok9'});
      expect(second).toHaveBeenCalledWith({type: 'verify', token: 'tok9'});
    } finally {
      getInitialURL.mockRestore();
      addEventListener.mockRestore();
    }
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest src/utils/parseDeepLink.test.ts src/utils/deepLinkHandler.test.ts`
Expected: FAIL — the four tests under `links belong to one server` (a link for `chat.example.org` is ignored, and a `coffeeshop.chat` link is accepted whichever server is active), and `setupDeepLinkListener` (the launch link is acted on every time the listener is set up).

- [ ] **Step 3: Make the parser aware of the active server**

In `mobile/src/utils/parseDeepLink.ts`:

Replace:

```ts
 * `/api/magic-link/:token`), and the `coffeeshop://` custom scheme.
 */
```

with:

```ts
 * `/api/magic-link/:token`), and the `coffeeshop://` custom scheme.
 *
 * An https link is acted on only when it belongs to the ACTIVE server. Its
 * token is a credential for the server that issued it and must never be sent
 * to a different one, so a link for any other host comes back as
 * `other-server` with no token.
 */
```

Replace:

```ts
export interface DeepLinkData {
  type: 'verify' | 'magic-link' | 'password-reset' | null;
  token: string | null;
}

// First path segment (slug) → deep-link type. Covers both the emailed slugs and
```

with:

```ts
export interface DeepLinkData {
  type: 'verify' | 'magic-link' | 'password-reset' | 'other-server' | null;
  token: string | null;
  /** Only for `other-server`: the host the link belongs to. */
  host?: string;
}

// Used when the caller does not say which server is active (tests, old callers).
const OFFICIAL_SERVER = 'https://coffeeshop.chat';

// First path segment (slug) → deep-link type. Covers both the emailed slugs and
```

Replace:

```ts
 * - Custom scheme:   coffeeshop://verify-email/<token>  ·  coffeeshop://verify?token=xxx
 * - Universal Links: https://coffeeshop.chat/verify-email/<token>  ·  /verify?token=xxx
 * - API paths:       https://coffeeshop.chat/api/users/verify-email/<token>
 */
export function parseDeepLink(url: string): DeepLinkData {
  try {
```

with:

```ts
 * - Custom scheme:   coffeeshop://verify-email/<token>  ·  coffeeshop://verify?token=xxx
 * - Universal Links: https://<active server>/verify-email/<token>  ·  /verify?token=xxx
 * - API paths:       https://<active server>/api/users/verify-email/<token>
 *
 * `activeServer` is the server the app is talking to (`https://host[:port]`);
 * its `www.` alias is accepted too.
 */
export function parseDeepLink(url: string, activeServer: string = OFFICIAL_SERVER): DeepLinkData {
  try {
```

Replace:

```ts
    // don't depend on the URL polyfill being loaded and stay fully typed.
    const host = ['https://www.coffeeshop.chat', 'https://coffeeshop.chat'].find(h =>
      url.startsWith(h),
    );
    if (host) {
      const [path, query] = url.slice(host.length).split('?');
      return resolvePath(path, parseQueryString(query));
    }

    return {type: null, token: null};
  } catch (error) {
```

with:

```ts
    // don't depend on the URL polyfill being loaded and stay fully typed.
    const link = /^https:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?/i.exec(url);
    if (!link) {
      return {type: null, token: null};
    }
    const data = resolvePath(link[2], parseQueryString(link[3]));
    if (!data.type) {
      return data;
    }
    const linkHost = link[1].toLowerCase();
    const activeHost = activeServer.replace(/^https?:\/\//, '').toLowerCase();
    if (linkHost === activeHost || linkHost === `www.${activeHost}`) {
      return data;
    }
    return {type: 'other-server', token: null, host: linkHost};
  } catch (error) {
```

- [ ] **Step 4: Tell the parser which server is active; act on the launch link once; say when a link is for another server**

`setupDeepLinkListener` runs again every time the navigator is mounted again, and since Task 5 a switch of server does exactly that. The platform keeps answering `Linking.getInitialURL()` with the link that launched the app, so without a guard a switch would act on that link a second time (a used login token; in Plan 3, a share link that reopens Choose a server after every switch). The same guard also stops today's repeat when `DeepLinkHandler`'s effect re-runs.

In `mobile/src/utils/deepLinkHandler.ts`:

Replace:

```ts
import apiClient from '@services/apiClient';
import {parseDeepLink, type DeepLinkData} from './parseDeepLink';
```

with:

```ts
import apiClient from '@services/apiClient';
import {getActiveServer} from '@services/serverStore';
import {parseDeepLink, type DeepLinkData} from './parseDeepLink';
```

Replace:

```ts
}

/**
 * Setup deep link listener
```

with:

```ts
}

// The link that launched the app is acted on ONCE per app run. This listener is
// set up again whenever the navigator is mounted again — which a switch of
// server does — and the platform keeps answering getInitialURL() with the same
// link; without this guard a switch would act on the launch link a second time.
let initialUrlHandled = false;

/**
 * Setup deep link listener
```

Replace:

```ts
  // Handle initial URL (app opened from deep link)
  Linking.getInitialURL().then(url => {
    if (url) {
      const data = parseDeepLink(url);
      if (data.type) {
        callback(data);
      }
    }
  });

  // Handle subsequent deep links (app already open)
  const subscription = Linking.addEventListener('url', event => {
    const data = parseDeepLink(event.url);
    if (data.type) {
```

with:

```ts
  // Handle initial URL (app opened from deep link)
  if (!initialUrlHandled) {
    initialUrlHandled = true;
    Linking.getInitialURL().then(url => {
      if (url) {
        const data = parseDeepLink(url, getActiveServer());
        if (data.type) {
          callback(data);
        }
      }
    });
  }

  // Handle subsequent deep links (app already open)
  const subscription = Linking.addEventListener('url', event => {
    const data = parseDeepLink(event.url, getActiveServer());
    if (data.type) {
```

In `mobile/src/navigation/AppNavigator.tsx`:

Replace:

```tsx
            (navigationRef as any).navigate('ResetPassword', {token: data.token});
          }
        }
      } catch (error) {
```

with:

```tsx
            (navigationRef as any).navigate('ResetPassword', {token: data.token});
          }
        } else if (data.type === 'other-server' && data.host) {
          // A link's token is only ever sent to the server that issued it.
          Alert.alert(
            'Link for another server',
            `This link is for ${data.host}. Switch to that server first, then open the link again.`,
            [{text: 'OK'}],
          );
        }
      } catch (error) {
```

- [ ] **Step 5: Run tests and type-check**

Run: `cd mobile && npx jest src/utils/parseDeepLink.test.ts src/utils/deepLinkHandler.test.ts && npx tsc --noEmit`
Expected: PASS (16 + 6 tests); `tsc` prints nothing.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/utils/parseDeepLink.ts mobile/src/utils/parseDeepLink.test.ts mobile/src/utils/deepLinkHandler.ts mobile/src/utils/deepLinkHandler.test.ts mobile/src/navigation/AppNavigator.tsx
git commit -m "feat(mobile): act on an https link only for the active server; act on the launch link once"
```

---

### Task 7: On-device check, knowledge base, full verification

**Files:**
- Modify: `CLAUDE.md`, `mobile/README.md`, `docs/01_development/05_mobile_app.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`

- [ ] **Step 1: Updating must not sign anyone out (emulator, local server)**

This plan changes no native code, so the debug app already on the emulator can load either version of the JavaScript from Metro. Use a **local** server throughout.

```bash
adb shell dumpsys package com.coffeeshopmobile | grep -E "versionName|lastUpdateTime"
grep -n "USE_PRODUCTION_SERVER\|DEV_SERVER_PORT" mobile/src/config/devServer.ts
PORT=5001 npm run dev            # repo root, in its own terminal; leave it running
```

a. The old version: `git checkout main`, set `USE_PRODUCTION_SERVER = false` in `mobile/src/config/devServer.ts` (**do not commit it**), then `cd mobile && npm run start -- --reset-cache` and, in another terminal, `cd mobile && npm run android`. Create an account ("Start Brewing Connections" → finish sign-up) and confirm you reach the main tabs. Stop Metro. `git checkout mobile/src/config/devServer.ts`.

b. The new version: `git checkout feat/choose-a-server-mobile-store`, set `USE_PRODUCTION_SERVER = false` again, `cd mobile && npm run start -- --reset-cache`, then relaunch the app without reinstalling it:

```bash
adb shell am force-stop com.coffeeshopmobile && adb shell monkey -p com.coffeeshopmobile 1
```

| Check | Expected |
|---|---|
| App opens | Straight into the main tabs as the same user — no welcome screen. |
| Send a message to TriviaBot | It is delivered and answered (a CSRF-protected request and the WebSocket both work). |
| `adb shell "run-as com.coffeeshopmobile sqlite3 databases/RKStorage 'select key from catalystLocalStorage'"` | Lists `user:10.0.2.2:5001` and `@signin_per_server_v1`; there is no bare `user` row and no `@active_server` row (the default server is never stored). If the emulator image has no `sqlite3`, skip this row. |
| Settings → Logout, then `adb shell am force-stop com.coffeeshopmobile && adb shell monkey -p com.coffeeshopmobile 1` | The welcome screen, both times. This is the on-device proof that the Android cookie removal (an expired cookie written over the real one) works; Jest can only show that it is attempted. |

If the emulator shows a black screen or `adb` hangs, see the emulator notes in `mobile/README.md` (cold-restart the emulator; `adb reverse tcp:8081 tcp:8081`).

Revert `USE_PRODUCTION_SERVER` to `true` and confirm `git status --short mobile/src/config/devServer.ts` prints nothing.

**Not checked here:** iOS. The iOS branch of the cookie removal (`CookieManager.clearByName`) is covered by Jest only.

- [ ] **Step 2: `CLAUDE.md`**

In the `### Mobile (\`/mobile/src\`)` list:

Replace the bullet that begins `` - `config/devServer.ts` - `` with:

```markdown
- `config/devServer.ts` - one-flip local-dev targeting: `USE_PRODUCTION_SERVER` (default `true`) + `DEV_SERVER_PORT` (`5001`, matching the server `.env` `PORT`); read by `services/serverStore.ts` **only**, which turns it into `DEFAULT_SERVER`. `serverStore.test.ts` fails if it is committed as `false`.
- `services/serverStore.ts` - **the one place that knows which server the app talks to.** `DEFAULT_SERVER` (release: `RELEASE_SERVER`, the constant a fork changes; dev: the `devServer.ts` switch), `getActiveServer()` / `setActiveServer(url, info?)` (AsyncStorage `@active_server`; choosing the default *removes* the key), `knownServers()` (`@known_servers`, default server always first), `fetchServerInfo(url)` (10 s; `ok` / `not_a_server` / `too_new` / `unreachable`; plain fetch without credentials), and `getActiveServerInfo()` / `loadActiveServerInfo()` (what `GET /api/server-info` said about the active server; a failed load is not cached). Nothing else may hold a server address — ask the store.
- `utils/serverAddress.ts` - pure helpers, no native imports: `normalizeServerAddress()` (`chat.example.org`, `https://…/` or a `coffeeshop://server/…` link → `https://host[:port]`; `http://` only when the caller allows it, i.e. dev builds), `serverHost()`, the per-server key names `userStorageKey()` / `csrfKeychainService()`, `webSocketUrl()`, and `parseServerInfo()` (version checked before shape; optional parts fail closed; text from an unknown server is cut to length and its links must be local paths).
- `contexts/ServerContext.tsx` - `ServerProvider` + `useServer()` → `{server, isDefault, switchServer}`. Loads the store (and runs `services/legacySignInMigration.ts` once) before anything below it renders, and keys its children by the server: **a switch remounts the user, socket, notification and navigation trees**, which is how in-memory state from one server never shows on another. `switchServer` also drops the per-server caches (`joinApi`, `inviteApi`, attestation, React Query). Any new module-level cache of server data must be dropped there too.
```

Replace the bullet that begins `` - `services/apiClient.ts` - `` with:

```markdown
- `services/apiClient.ts` - HTTP client with cookie/CSRF handling, talking to `getActiveServer()`; accepts optional `extraHeaders` on `post()`/`put()`/`patch()`/`delete()` calls. **Sign-in data is per server:** cookies are read and written for one server's URL, the CSRF token lives in Keychain service `csrf_token:<host>` (in memory: a map keyed by server), and the cached user in AsyncStorage `user:<host>` (`UserContext`). `request()` reads the active server once and files the reply's cookies and token under that server even if a switch happens meanwhile. `clearSession(server?)` clears one server only. There is no `API_BASE_URL` export any more.
```

In the bullet that begins `` - `services/tosApi.ts` - ``, replace `` `fetchTos()` GETs `{API_BASE_URL}/TOS.md` (the live canonical ToS, same doc as web) `` with:

```markdown
`fetchTos()` GETs the active server's `/TOS.md` (that server's live Terms, same doc as its web app)
```

In the `## Gotchas` section, add these two bullets directly before the bullet that begins `- **Drizzle wraps Postgres errors`:

```markdown
- **Mobile: never `CookieManager.clearAll()`, and `clearByName` is iOS-only.** Each server the app has used keeps its own session cookie, so clearing everything would sign the person out of servers they are not even on. `@react-native-cookies/cookies` can delete one cookie by name on iOS only — on Android `clearByName` rejects (`Cannot remove a single cookie by name on Android`). `apiClient.clearCookies()` therefore overwrites each of the server's cookies with an already-expired one on Android (`setFromResponse(url, "<name>=; Path=/; Max-Age=0; …")`). Pinned by `mobile/src/services/apiClient.test.ts`; the real removal can only be seen on a device (log out, relaunch, still logged out).

- **Mobile Jest: AsyncStorage is stubbed for every suite, and a rendered Paper `TextInput` must be unmounted.** `mobile/__mocks__/@react-native-async-storage/async-storage.js` exists because `services/serverStore.ts` imports AsyncStorage and nearly everything imports the store; a suite that cares what is stored still declares its own `jest.mock` factory. Separately: react-native-paper's `TextInput` keeps a timer running. A test file that renders one and does not unmount it in `afterEach` makes **a different, unrelated suite** fail at random (`window.dispatchEvent is not a function`, or "import a file after the Jest environment has been torn down") — the timer fires in the shared worker after the file is done. Found 2026-12-08 in `InviteScreen.test.tsx`; every screen test added since unmounts.

```

- [ ] **Step 3: `docs/01_development/05_mobile_app.md`**

In the `### Contexts` table, add this row directly before the `UserContext.tsx` row:

```markdown
| `ServerContext.tsx` | `ServerProvider` + `useServer()`: loads the chosen server before anything else renders, and remounts everything below it when the server changes |
```

In the `### Services` table, replace the `apiClient.ts` row with:

```markdown
| `apiClient.ts` | Typed fetch helpers that target the same REST API as the web client, on the **active server** (`serverStore`). Cookies and the CSRF token are kept per server; `clearSession()` clears one server only |
| `serverStore.ts` | The one place that knows the server address: `DEFAULT_SERVER`, `getActiveServer()` / `setActiveServer()`, `knownServers()`, `fetchServerInfo()`, `loadActiveServerInfo()`; see "Choosing a server" below |
| `legacySignInMigration.ts` | One-time move of the pre-server-choice keys (`user`, Keychain `csrf_token`) to the default server's per-server keys, so an update signs nobody out |
```

In the same table, in the `tosApi.ts` row, replace `` `fetchTos()` GETs `{API_BASE_URL}/TOS.md` — the same static asset the web client renders `` with:

```markdown
`fetchTos()` GETs the active server's `/TOS.md` — the same static asset that server's web client renders
```

In the `### Config` table, replace the `devServer.ts` row with:

```markdown
| `devServer.ts` | One-flip local-dev server targeting — `USE_PRODUCTION_SERVER` (default `true`) and `DEV_SERVER_PORT` (`5001`, matching the server `.env` `PORT`). Read only by `services/serverStore.ts`, which turns it into `DEFAULT_SERVER`; release builds always default to production regardless of these values. |
```

Add this section directly before the `## Shared types from \`shared/\`` heading (after the `---` that closes the joining-rules section, keep one `---` between sections):

```markdown
## Choosing a server

The app is not tied to one server. `services/serverStore.ts` holds the address of the **active server**
and is the only module that does; everything else asks `getActiveServer()`.

- **Default.** `DEFAULT_SERVER` is `https://coffeeshop.chat` in release builds and the `config/devServer.ts`
  switch in dev builds. A fork ships its own default by changing `RELEASE_SERVER` in `serverStore.ts`.
- **Start-up.** `ServerProvider` (`contexts/ServerContext.tsx`) reads the saved choice (AsyncStorage
  `@active_server`) before the first request and renders nothing until it has.
- **One server at a time, each with its own sign-in.** Session cookies are scoped per host by the
  platform cookie store; the CSRF token is in Keychain service `csrf_token:<host>`; the cached user is
  in AsyncStorage `user:<host>`. Nothing from one server is ever sent to another, and logging out clears
  the active server only.
- **Switching.** `useServer().switchServer(url)` saves the choice, drops the per-server caches and
  remounts the user, socket, notification and navigation trees. The server left behind keeps its
  session on the device, so switching back goes straight into the app.
- **Links.** An https verification, login or reset link is acted on only when it belongs to the active
  server; a link for another server shows a message and its token is not sent anywhere.
- **Updating from a version before server choice.** `services/legacySignInMigration.ts` moves the old
  `user` and `csrf_token` entries to the default server's keys once (marker `@signin_per_server_v1`).

---

```

In the "Running the mobile app locally" section, replace the sentence that begins `` `apiClient.ts` `` and ends ``both derive their base URL from this single config.`` (it follows "the iOS simulator as `localhost`;") with:

```markdown
`services/serverStore.ts` turns this single config into `DEFAULT_SERVER`, which `apiClient.ts` and `WebSocketContext.tsx` follow.
```

- [ ] **Step 4: Repo structure, README, roadmap**

In `docs/01_development/02_repo_structure.md`, in the mobile tree:

Replace the two lines that begin `    ├── config/       # devServer.ts` (that line and its continuation) with:

```
    ├── config/       # devServer.ts — one-flip local-dev targeting (USE_PRODUCTION_SERVER,
                      #     DEV_SERVER_PORT=5001); read only by services/serverStore.ts
```

Replace the line `    ├── services/     # apiClient.ts (exports API_BASE_URL), queryClient.ts` with:

```
    ├── services/     # apiClient.ts (talks to the active server; per-server cookies + CSRF), queryClient.ts
                      #   serverStore.ts — THE one place that knows the server address: DEFAULT_SERVER,
                      #     getActiveServer/setActiveServer, knownServers, fetchServerInfo
                      #   legacySignInMigration.ts — one-time move of the old sign-in keys to per-server keys
```

Replace the line `    ├── contexts/     # UserContext, WebSocketContext, ThemeContext, NotificationContext` with:

```
    ├── contexts/     # ServerContext (loads the server choice first; a switch remounts everything below),
                      #   UserContext, WebSocketContext, ThemeContext, NotificationContext
```

In the `tosApi.ts` line of the same tree, replace `fetchTos() GETs {API_BASE_URL}/TOS.md (live canonical ToS)` with `fetchTos() GETs the active server's /TOS.md (its live Terms)`.

Add directly after the line that begins `                      #   avatarUrl.ts`:

```
                      #   serverAddress.ts — pure server-address helpers: normalizeServerAddress, per-server
                      #     key names, webSocketUrl, parseServerInfo (no native imports)
```

In `mobile/README.md`, in the `#### Cookie Management` section, add after the numbered list:

```markdown

Sign-in data is kept **per server** (the app can talk to servers other than the default one — see
"Choosing a server" in `docs/01_development/05_mobile_app.md`): cookies are read and written for the
active server's URL, the CSRF token is in Keychain service `csrf_token:<host>`, and the cached user is
in AsyncStorage `user:<host>`. Logging out clears the active server only — never `CookieManager.clearAll()`.
```

In the same file, in the "Local-server targeting — one-flip workflow" block, add after step 3:

```markdown
4. The flag sets the **default** server only. If a different server was chosen in the app, that choice
   is saved on the device and wins; clear it with `adb shell pm clear com.coffeeshopmobile`.
```

In `docs/00_overview/04_roadmap.md`, replace the row that begins `| App reads its server from a store | Planned |` with:

```markdown
| App reads its server from a store | Done | `services/serverStore.ts` is the only holder of the address; `apiClient`, the WebSocket, Terms, avatars and deep links follow it. Sign-in data is per server (`user:<host>`, Keychain `csrf_token:<host>`, cookies per host) with a one-time move of the old keys. No UI to change the server yet. Checked on the Android emulator against a local server (update without being signed out; logout); iOS by Jest only. |
```

- [ ] **Step 5: Full verification**

```bash
(cd mobile && npx tsc --noEmit && npm run lint && npx jest 2>&1 | grep -E "^FAIL|^Tests:|^Test Suites:" | sort -u)
npm run check && npm run lint && npm test
```

Expected: `tsc` prints nothing; both lints exit 0; mobile Jest prints exactly

```
FAIL __tests__/App.test.tsx
Test Suites: 1 failed, 36 passed, 37 total
Tests:       290 passed, 290 total
```

and the root commands exit 0.

- [ ] **Step 6: Commit**

```bash
git add CLAUDE.md mobile/README.md docs/01_development/05_mobile_app.md docs/01_development/02_repo_structure.md docs/00_overview/04_roadmap.md
git commit -m "docs(mobile): server store, per-server sign-in data, and the two Jest gotchas"
```

---

## Release note

Nothing a user can see changes in this plan, so it can ship on its own in a test build (bump `versionCode` / `versionName` in `mobile/android/app/build.gradle`, `./gradlew assembleRelease`, GitHub pre-release). What that build proves in the field is the one-time move: people updating from 1.5 or earlier must still be signed in afterwards.
