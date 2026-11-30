# RN iOS App Attest Mobile Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the React Native iOS app register a Secure-Enclave App Attest key once and attach a fresh `(userId,duelId)`-bound assertion to each duel answer, so the Phase-2c server flips `earnAttested` and iOS earns Beans (RN module is the last client piece; on-device verification is a manual release gate).

**Architecture:** A thin Swift `AppAttest` native module wraps `DCAppAttestService` (all SHA-256 + the `base64(JSON{keyId,assertion})` token assembled natively). JS in `mobile/src/services/attestation.ts` orchestrates: `getAttestationToken` becomes platform-aware (`{token,platform}|null`), lazily registers the key on the first iOS earn (keyId in AsyncStorage), then serves a per-duel TTL-cached assertion. Fail-closed throughout: any failure → `null` → no header → earn 0, duel still plays.

**Tech Stack:** React Native, TypeScript, jest; Swift + DeviceCheck (`DCAppAttestService`) + CryptoKit; `@react-native-async-storage/async-storage`.

**Spec:** `docs/superpowers/specs/2026-06-04-rn-ios-app-attest-mobile-design.md`

**Conventions:** All commands run from `mobile/`. Tests: `npm test` (jest). Lint: `npm run lint`. Typecheck: `npx tsc --noEmit -p tsconfig.json` (there is no `npm run check` in mobile). Shell note: `grep` is broken in this environment — use ripgrep (`rg`) or the Read tool.

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `mobile/src/services/attestation.ts` | Platform-aware `getAttestationToken`; Android branch (refactor) + iOS branch (register + assertion) | 1, 2 |
| `mobile/src/services/duelApi.ts` | `answer()` reads `{token,platform}` from the service (drop hardcoded `'android'`) | 1 |
| `mobile/src/services/attestation.test.ts` | Android shape tests (update) + iOS tests (add) + nonce known-vector | 1, 2 |
| `mobile/src/services/duelApi.test.ts` | Update mock to `{token,platform}`; add iOS-platform case | 1, 2 |
| `mobile/ios/CoffeeShopMobile/AppAttest.swift` + `AppAttest.m` | Swift `DCAppAttestService` native module (manual gate, no JS test) | 3 |
| `mobile/README.md`, `CLAUDE.md`, `docs/**` | On-device checklist + docs | 4 |

**Do NOT touch the server.** The server endpoints (`POST /api/attestation/ios/challenge`, `/register`) and the duel-answer verifier are merged and fixed.

---

## Task 1: Platform-aware `getAttestationToken` + `duelApi` wiring (Android unchanged)

**Files:**
- Modify: `mobile/src/services/attestation.ts`
- Modify: `mobile/src/services/duelApi.ts` (the `answer` method, ~lines 85-96)
- Modify: `mobile/src/services/attestation.test.ts`, `mobile/src/services/duelApi.test.ts`

- [ ] **Step 1: Update the existing tests to the new return shape (write failing)**

In `mobile/src/services/attestation.test.ts`, the Android `getAttestationToken` cases currently assert a raw string. Change the four behavioral assertions to expect the object shape (leave the `nonce contract` block untouched):

```ts
  it('returns the native token on success', async () => {
    mockRequestIntegrityToken.mockResolvedValue('TOKEN_1');
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'TOKEN_1', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledWith('u1', 'd1');
  });
  it('returns null (never throws) when the native call rejects', async () => {
    mockRequestIntegrityToken.mockRejectedValue(new Error('no play services'));
    await expect(getAttestationToken('u1', 'd1')).resolves.toBeNull();
  });
  it('returns null on non-Android', async () => {
    (Platform as any).OS = 'ios';
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockRequestIntegrityToken).not.toHaveBeenCalled();
  });
  it('caches per duel within the TTL (one native call), re-acquires after expiry', async () => {
    jest.useFakeTimers();
    mockRequestIntegrityToken.mockResolvedValueOnce('T1').mockResolvedValueOnce('T2');
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'T1', platform: 'android' });
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'T1', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(240_001);
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'T2', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
  it('caches per duel id (different duel -> separate token)', async () => {
    mockRequestIntegrityToken.mockResolvedValueOnce('TA').mockResolvedValueOnce('TB');
    expect(await getAttestationToken('u1', 'dA')).toEqual({ token: 'TA', platform: 'android' });
    expect(await getAttestationToken('u1', 'dB')).toEqual({ token: 'TB', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledTimes(2);
  });
```

In `mobile/src/services/duelApi.test.ts`, change the first test's mock + assertion to the object shape (the null + missing-userId cases stay as-is):

```ts
  it('attaches x-attestation headers when a token is available', async () => {
    mockGetAttestationToken.mockResolvedValue({ token: 'TOK', platform: 'android' });
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(mockGetAttestationToken).toHaveBeenCalledWith('u1', 'd1');
    expect(mockPost).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' },
      { 'x-attestation-token': 'TOK', 'x-attestation-platform': 'android' });
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (from `mobile/`): `npm test -- attestation.test duelApi.test`
Expected: FAIL — current code returns a string, so `toEqual({token,platform})` fails.

- [ ] **Step 3: Refactor `attestation.ts` to the platform-aware shape (Android only for now)**

Replace the entire contents of `mobile/src/services/attestation.ts` with:

```ts
import { NativeModules, Platform } from 'react-native';

const TTL_MS = 240_000; // 4 min — under the server's 5-min freshness window

export interface AttestationResult {
  token: string;
  platform: 'android' | 'ios';
}

interface PlayIntegrityNative {
  requestIntegrityToken(userId: string, duelId: string): Promise<string>;
}
const playIntegrity: PlayIntegrityNative | undefined = (NativeModules as any).PlayIntegrity;

// Per-duel token cache (Android Play Integrity token OR iOS assertion token), keyed
// by duelId. A device is only one platform, so there's no cross-platform collision.
const cache = new Map<string, { token: string; acquiredAt: number }>();

/** Acquire an attestation token bound to (userId, duelId) for the duel-answer
 *  header, with its platform. Cached per duel under the server's freshness window.
 *  Returns null on ANY failure (unsupported, missing module, offline, error) —
 *  NEVER throws, so a duel answer is never blocked; the user simply earns nothing
 *  for that duel. */
export async function getAttestationToken(
  userId: string,
  duelId: string,
): Promise<AttestationResult | null> {
  if (Platform.OS === 'android') return androidToken(userId, duelId);
  return null; // iOS added in the next task; other platforms never attest
}

async function androidToken(userId: string, duelId: string): Promise<AttestationResult | null> {
  if (!playIntegrity?.requestIntegrityToken) return null;
  const hit = cache.get(duelId);
  if (hit && Date.now() - hit.acquiredAt < TTL_MS) return { token: hit.token, platform: 'android' };
  try {
    const token = await playIntegrity.requestIntegrityToken(userId, duelId);
    if (!token) return null;
    cache.set(duelId, { token, acquiredAt: Date.now() });
    return { token, platform: 'android' };
  } catch {
    console.warn('[attestation] Play Integrity token unavailable; earning skipped for this duel.');
    return null;
  }
}

/** Clear the per-duel token cache (tests / explicit invalidation). */
export function clearAttestationCache(duelId?: string): void {
  if (duelId) cache.delete(duelId);
  else cache.clear();
}
```

- [ ] **Step 4: Update `duelApi.answer` to use the platform from the service**

In `mobile/src/services/duelApi.ts`, replace the `answer` body's attestation lines (currently lines ~85-89) so the header platform comes from the result:

```ts
  answer: async (id: string, questionId: string, selectedAnswer: string, userId?: string) => {
    const att = userId ? await getAttestationToken(userId, id) : null;
    const extraHeaders = att
      ? { 'x-attestation-token': att.token, 'x-attestation-platform': att.platform }
      : undefined;
    return apiClient.post<{
      accepted: boolean;
      isCorrect: boolean;
      pointsAwarded: number;
      runComplete: boolean;
      correctAnswer: string;
    }>(`/api/duels/${id}/answer`, { questionId, selectedAnswer }, extraHeaders);
  },
```

- [ ] **Step 5: Run tests + typecheck**

Run: `npm test -- attestation.test duelApi.test` → PASS.
Run: `npx tsc --noEmit -p tsconfig.json` → 0 errors.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/services/attestation.ts mobile/src/services/duelApi.ts mobile/src/services/attestation.test.ts mobile/src/services/duelApi.test.ts
git commit -m "refactor(mobile): platform-aware getAttestationToken return shape"
```

---

## Task 2: iOS branch — lazy register + assertion (JS, testable)

**Files:**
- Modify: `mobile/src/services/attestation.ts`
- Modify: `mobile/src/services/attestation.test.ts` (add an iOS describe block)
- Modify: `mobile/src/services/duelApi.test.ts` (add an iOS-platform case)

- [ ] **Step 1: Write the failing iOS tests**

Add a new test file section. Because the existing `attestation.test.ts` mocks `react-native` with only `PlayIntegrity`, add a **separate** describe + the AppAttest/apiClient/AsyncStorage mocks. Append to `mobile/src/services/attestation.test.ts`:

```ts
// ── iOS App Attest ───────────────────────────────────────────────────────────
const mockIsSupported = jest.fn();
const mockGenerateKey = jest.fn();
const mockAttest = jest.fn();
const mockGenerateAssertionToken = jest.fn();
const mockApiPost = jest.fn();
const mockStore = new Map<string, string>();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
  setItem: jest.fn((k: string, v: string) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k: string) => { mockStore.delete(k); return Promise.resolve(); }),
}));
jest.mock('./apiClient', () => ({ apiClient: { post: (...a: any[]) => mockApiPost(...a), get: jest.fn() } }));

// Make NativeModules.AppAttest resolve via the mocks (the react-native mock above
// only defined PlayIntegrity; extend it). NOTE: do this by augmenting the mocked
// NativeModules object.
import { NativeModules } from 'react-native';
(NativeModules as any).AppAttest = {
  isSupported: (...a: any[]) => mockIsSupported(...a),
  generateKey: (...a: any[]) => mockGenerateKey(...a),
  attest: (...a: any[]) => mockAttest(...a),
  generateAssertionToken: (...a: any[]) => mockGenerateAssertionToken(...a),
};

describe('getAttestationToken (iOS App Attest)', () => {
  beforeEach(() => {
    [mockIsSupported, mockGenerateKey, mockAttest, mockGenerateAssertionToken, mockApiPost].forEach(m => m.mockReset());
    mockStore.clear();
    clearAttestationCache();
    (Platform as any).OS = 'ios';
    mockIsSupported.mockResolvedValue(true);
    mockGenerateKey.mockResolvedValue('KEY1');
    mockAttest.mockResolvedValue('ATTEST_B64');
    mockApiPost.mockImplementation((url: string) =>
      url.endsWith('/challenge') ? Promise.resolve({ challenge: 'CHAL' }) : Promise.resolve({ registered: true }));
    mockGenerateAssertionToken.mockResolvedValue('IOS_TOKEN');
  });
  afterAll(() => { (Platform as any).OS = 'android'; });

  it('returns null when App Attest is unsupported', async () => {
    mockIsSupported.mockResolvedValue(false);
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockGenerateKey).not.toHaveBeenCalled();
  });

  it('first call registers exactly once then returns the assertion token', async () => {
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'IOS_TOKEN', platform: 'ios' });
    expect(mockGenerateKey).toHaveBeenCalledTimes(1);
    expect(mockApiPost).toHaveBeenCalledWith('/api/attestation/ios/challenge', {});
    expect(mockApiPost).toHaveBeenCalledWith('/api/attestation/ios/register', { keyId: 'KEY1', attestation: 'ATTEST_B64', challenge: 'CHAL' });
    expect(mockStore.get('appattest_keyId:u1')).toBe('KEY1');
    expect(mockGenerateAssertionToken).toHaveBeenCalledWith('KEY1', 'u1', 'd1');
  });

  it('reuses the stored keyId on a later call (no second register)', async () => {
    mockStore.set('appattest_keyId:u1', 'KEYX');
    expect(await getAttestationToken('u1', 'd2')).toEqual({ token: 'IOS_TOKEN', platform: 'ios' });
    expect(mockGenerateKey).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalledWith('/api/attestation/ios/register', expect.anything());
    expect(mockGenerateAssertionToken).toHaveBeenCalledWith('KEYX', 'u1', 'd2');
  });

  it('caches the assertion per duel within the TTL (one native call)', async () => {
    mockStore.set('appattest_keyId:u1', 'KEYX');
    await getAttestationToken('u1', 'd3');
    await getAttestationToken('u1', 'd3');
    expect(mockGenerateAssertionToken).toHaveBeenCalledTimes(1);
  });

  it('returns null and does NOT store the keyId when register fails', async () => {
    mockApiPost.mockImplementation((url: string) =>
      url.endsWith('/challenge') ? Promise.resolve({ challenge: 'CHAL' }) : Promise.reject(new Error('409')));
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockStore.has('appattest_keyId:u1')).toBe(false);
  });

  it('returns null (never throws) when the native assertion rejects', async () => {
    mockStore.set('appattest_keyId:u1', 'KEYX');
    mockGenerateAssertionToken.mockRejectedValue(new Error('boom'));
    await expect(getAttestationToken('u1', 'd1')).resolves.toBeNull();
  });

  it('clears the stored keyId on an INVALID_KEY error so the next call re-registers', async () => {
    mockStore.set('appattest_keyId:u1', 'STALE');
    const invalid: any = new Error('invalid key'); invalid.code = 'INVALID_KEY';
    mockGenerateAssertionToken.mockRejectedValueOnce(invalid).mockResolvedValue('IOS_TOKEN');
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockStore.has('appattest_keyId:u1')).toBe(false);
    // next call (cache cleared for the duel) re-registers and succeeds
    clearAttestationCache('d1');
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'IOS_TOKEN', platform: 'ios' });
    expect(mockGenerateKey).toHaveBeenCalledTimes(1); // re-registered
  });
});
```

In `mobile/src/services/duelApi.test.ts`, add:

```ts
  it('attaches the ios platform header when the service reports ios', async () => {
    mockGetAttestationToken.mockResolvedValue({ token: 'IOSTOK', platform: 'ios' });
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(mockPost).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' },
      { 'x-attestation-token': 'IOSTOK', 'x-attestation-platform': 'ios' });
  });
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- attestation.test duelApi.test`
Expected: FAIL — iOS branch returns `null` (no iOS support yet); `duelApi` ios case passes already (it's platform-agnostic now), the attestation iOS cases fail.

- [ ] **Step 3: Implement the iOS branch in `attestation.ts`**

Add the imports + iOS code. Add at the top (after the existing imports):

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';
```

Add the native typing + api + state (after the `playIntegrity` const):

```ts
interface AppAttestNative {
  isSupported(): Promise<boolean>;
  generateKey(): Promise<string>;
  attest(keyId: string, challenge: string): Promise<string>;
  generateAssertionToken(keyId: string, userId: string, duelId: string): Promise<string>;
}
const appAttest: AppAttestNative | undefined = (NativeModules as any).AppAttest;

const iosAttestApi = {
  challenge: () => apiClient.post<{ challenge: string }>('/api/attestation/ios/challenge', {}),
  register: (body: { keyId: string; attestation: string; challenge: string }) =>
    apiClient.post<{ registered: boolean }>('/api/attestation/ios/register', body),
};

let iosSupported: boolean | undefined; // checked once
const registering = new Map<string, Promise<string | null>>(); // userId -> in-flight registration

function keyIdKey(userId: string): string {
  return `appattest_keyId:${userId}`;
}
```

Change `getAttestationToken` to dispatch iOS:

```ts
export async function getAttestationToken(
  userId: string,
  duelId: string,
): Promise<AttestationResult | null> {
  if (Platform.OS === 'android') return androidToken(userId, duelId);
  if (Platform.OS === 'ios') return iosToken(userId, duelId);
  return null;
}
```

Add the iOS branch + register helper:

```ts
async function iosToken(userId: string, duelId: string): Promise<AttestationResult | null> {
  if (!appAttest) return null;
  if (iosSupported === undefined) {
    try { iosSupported = await appAttest.isSupported(); } catch { iosSupported = false; }
  }
  if (!iosSupported) return null;

  const hit = cache.get(duelId);
  if (hit && Date.now() - hit.acquiredAt < TTL_MS) return { token: hit.token, platform: 'ios' };

  try {
    const keyId = await ensureRegistered(userId);
    if (!keyId) return null;
    const token = await appAttest.generateAssertionToken(keyId, userId, duelId);
    if (!token) return null;
    cache.set(duelId, { token, acquiredAt: Date.now() });
    return { token, platform: 'ios' };
  } catch (e: any) {
    if (e?.code === 'INVALID_KEY') {
      await AsyncStorage.removeItem(keyIdKey(userId)).catch(() => {});
    }
    console.warn('[attestation] App Attest unavailable; earning skipped for this duel.');
    return null;
  }
}

/** Lazily register a Secure-Enclave key once per user; returns the stored keyId or
 *  null on failure (NOT stored). An in-flight guard prevents concurrent first-answers
 *  from double-registering. */
async function ensureRegistered(userId: string): Promise<string | null> {
  const existing = await AsyncStorage.getItem(keyIdKey(userId));
  if (existing) return existing;

  let inflight = registering.get(userId);
  if (!inflight) {
    inflight = (async () => {
      const keyId = await appAttest!.generateKey();
      const { challenge } = await iosAttestApi.challenge();
      const attestation = await appAttest!.attest(keyId, challenge);
      await iosAttestApi.register({ keyId, attestation, challenge });
      await AsyncStorage.setItem(keyIdKey(userId), keyId);
      return keyId;
    })()
      .catch(() => null)
      .finally(() => registering.delete(userId));
    registering.set(userId, inflight);
  }
  return inflight;
}
```

Update `clearAttestationCache` so a full clear also resets the support + in-flight state (keeps tests deterministic and serves as a real invalidation hook):

```ts
export function clearAttestationCache(duelId?: string): void {
  if (duelId) {
    cache.delete(duelId);
  } else {
    cache.clear();
    iosSupported = undefined;
    registering.clear();
  }
}
```

- [ ] **Step 4: Run tests + typecheck**

Run: `npm test -- attestation.test duelApi.test` → all PASS (Android + iOS + nonce vector + duelApi).
Run: `npx tsc --noEmit -p tsconfig.json` → 0 errors.
Run (full mobile suite, no regressions): `npm test`

- [ ] **Step 5: Commit**

```bash
git add mobile/src/services/attestation.ts mobile/src/services/attestation.test.ts mobile/src/services/duelApi.test.ts
git commit -m "feat(mobile): iOS App Attest in getAttestationToken (lazy register + assertion)"
```

---

## Task 3: Swift `AppAttest` native module (manual on-device gate — no JS test)

**Files:**
- Create: `mobile/ios/CoffeeShopMobile/AppAttest.swift`
- Create: `mobile/ios/CoffeeShopMobile/AppAttest.m`

**This task is NOT verifiable in this environment** (no Xcode/iOS device). It provides the complete module code + the exact Xcode wiring; the verification gate is the on-device checklist in Task 4. Build/typecheck of the JS is unaffected (RN resolves `NativeModules.AppAttest` at runtime only).

- [ ] **Step 1: Create `mobile/ios/CoffeeShopMobile/AppAttest.swift`**

```swift
import Foundation
import DeviceCheck
import CryptoKit

@objc(AppAttest)
class AppAttest: NSObject {

  private let service = DCAppAttestService.shared

  @objc static func requiresMainQueueSetup() -> Bool { return false }

  @objc(isSupported:rejecter:)
  func isSupported(_ resolve: RCTPromiseResolveBlock, rejecter reject: RCTPromiseRejectBlock) {
    resolve(service.isSupported)
  }

  @objc(generateKey:rejecter:)
  func generateKey(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
    service.generateKey { keyId, error in
      if let error = error { Self.rejectError(error, reject); return }
      guard let keyId = keyId else { reject("NO_KEY", "generateKey returned no keyId", nil); return }
      resolve(keyId)
    }
  }

  @objc(attest:challenge:resolver:rejecter:)
  func attest(_ keyId: String, challenge: String,
              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
    let clientDataHash = Data(SHA256.hash(data: Data(challenge.utf8)))
    service.attestKey(keyId, clientDataHash: clientDataHash) { attestation, error in
      if let error = error { Self.rejectError(error, reject); return }
      guard let attestation = attestation else { reject("NO_ATTESTATION", "attestKey returned no object", nil); return }
      resolve(attestation.base64EncodedString())
    }
  }

  @objc(generateAssertionToken:userId:duelId:resolver:rejecter:)
  func generateAssertionToken(_ keyId: String, userId: String, duelId: String,
                              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
    // nonce = base64url(SHA256("userId:duelId")) — MUST match the server + the JS known-vector.
    let nonceDigest = Data(SHA256.hash(data: Data("\(userId):\(duelId)".utf8)))
    let nonce = Self.base64url(nonceDigest)
    // The device signs over clientDataHash = SHA256(nonce).
    let clientDataHash = Data(SHA256.hash(data: Data(nonce.utf8)))
    service.generateAssertion(keyId, clientDataHash: clientDataHash) { assertion, error in
      if let error = error { Self.rejectError(error, reject); return }
      guard let assertion = assertion else { reject("NO_ASSERTION", "generateAssertion returned no object", nil); return }
      let payload: [String: String] = ["keyId": keyId, "assertion": assertion.base64EncodedString()]
      guard let jsonData = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
        reject("ENCODE_FAILED", "could not encode assertion token", nil); return
      }
      resolve(jsonData.base64EncodedString()) // token = base64(JSON{keyId, assertion})
    }
  }

  private static func base64url(_ data: Data) -> String {
    return data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  // Map Apple's invalid-key error to a distinguishable JS code so the JS layer can
  // clear the stored keyId and re-register.
  private static func rejectError(_ error: Error, _ reject: RCTPromiseRejectBlock) {
    if let dcError = error as? DCError, dcError.code == .invalidKey {
      reject("INVALID_KEY", "App Attest key is invalid", error)
    } else {
      reject("APP_ATTEST_ERROR", error.localizedDescription, error)
    }
  }
}
```

- [ ] **Step 2: Create `mobile/ios/CoffeeShopMobile/AppAttest.m` (the RN bridge)**

```objc
#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(AppAttest, NSObject)

RCT_EXTERN_METHOD(isSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(generateKey:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(attest:(NSString *)keyId
                  challenge:(NSString *)challenge
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(generateAssertionToken:(NSString *)keyId
                  userId:(NSString *)userId
                  duelId:(NSString *)duelId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
```

- [ ] **Step 3: Wire into Xcode + entitlement (documented; needs Xcode/Apple account)**

These steps are performed in Xcode on a machine with the Apple toolchain — they cannot be run here:
1. **Add both files to the target:** in Xcode, add `AppAttest.swift` and `AppAttest.m` to the `CoffeeShopMobile` target (drag into the project navigator under the app group; ensure "Target Membership" = CoffeeShopMobile). RN's autolinking is not needed — `RCT_EXTERN_MODULE` registers the module at runtime.
2. **Bridging header:** the project is Swift (`AppDelegate.swift`). The `RCT_EXTERN_MODULE` macro in `AppAttest.m` requires `#import <React/RCTBridgeModule.h>` (already in the file). If Xcode prompts to create an Objective-C bridging header when adding the first `.m`, accept it; ensure the build setting `SWIFT_OBJC_BRIDGING_HEADER` points at it. The Swift file needs no bridging-header entry (it imports React symbols via the umbrella automatically through the bridge); if `RCTPromiseResolveBlock`/`RCTPromiseRejectBlock` are unresolved in Swift, add `#import <React/RCTBridgeModule.h>` to the bridging header.
3. **App Attest entitlement:** in `mobile/ios/CoffeeShopMobile/CoffeeShopMobile.entitlements`, add the App Attest environment key:
   ```xml
   <key>com.apple.developer.devicecheck.appattest-environment</key>
   <string>development</string>
   ```
   Use `development` for dev/TestFlight builds (must match the server's `APP_ATTEST_ALLOW_DEVELOPMENT=true`); set `production` for App Store builds (server `APP_ATTEST_ALLOW_DEVELOPMENT=false`). This requires the App ID to have the App Attest capability enabled in the Apple Developer portal.
4. `cd mobile/ios && pod install` (no new pods are required — DeviceCheck/CryptoKit are system frameworks — but re-run to refresh the project if needed).

- [ ] **Step 4: Commit**

```bash
git add mobile/ios/CoffeeShopMobile/AppAttest.swift mobile/ios/CoffeeShopMobile/AppAttest.m
git commit -m "feat(mobile/ios): AppAttest Swift native module (DCAppAttestService)"
```

(If you also edited the `.entitlements` / Xcode project in step 3 on a Mac, add those too; in this environment leave them for the on-device step.)

---

## Task 4: Docs + on-device checklist

**Files:**
- Modify: `mobile/README.md`, `CLAUDE.md`, `docs/00_overview/04_roadmap.md`, `docs/01_development/06_api_and_websocket.md`

- [ ] **Step 1: `mobile/README.md`** — find the existing "Play Integrity — on-device verification" section (read it for the format) and add a sibling section:

```markdown
## App Attest (iOS) — on-device verification

The `AppAttest` native module + the iOS branch of `getAttestationToken` can only be
verified on a real iOS device — not in CI/JS tests. Checklist:

1. Set `com.apple.developer.devicecheck.appattest-environment` in
   `ios/CoffeeShopMobile/CoffeeShopMobile.entitlements` to `development` (dev/TestFlight)
   or `production` (App Store). Enable the App Attest capability on the App ID in the
   Apple Developer portal.
2. Match the server: `development` ⇄ `APP_ATTEST_ALLOW_DEVELOPMENT=true`; `production`
   ⇄ `false`. The server must have `APP_ATTEST_APP_ID=<TeamID>.<bundleId>` set.
3. Build to a real device (App Attest is unavailable in the simulator).
4. Play a duel and submit an answer. Expect: the first answer registers a key
   (`POST /api/attestation/ios/challenge` + `/register` succeed), then the answer sends
   `x-attestation-token` + `x-attestation-platform: ios`, the server flips `earnAttested`,
   and Beans are credited.
5. Known unknowns: the keyId is stored in AsyncStorage under `appattest_keyId:<userId>`
   (cleared on uninstall → re-registers); an invalid/cleared key self-heals on the next
   earn attempt.
```

- [ ] **Step 2: `CLAUDE.md`** — in the Mobile section (find the Play Integrity native-module description), add: `AppAttest.swift` + `AppAttest.m` (`DCAppAttestService` wrapper: `isSupported`/`generateKey`/`attest`/`generateAssertionToken`; nonce + token assembled natively); `getAttestationToken` now returns `{token, platform}` and lazily registers an App Attest key (keyId in AsyncStorage `appattest_keyId:<userId>`) on the first iOS earn. Keep it terse, matching the existing mobile bullets.

- [ ] **Step 3: `docs/00_overview/04_roadmap.md`** — find the Pro Tier Phase 2c / RN attestation area. Add a row mirroring the RN Play Integrity wording: "RN iOS App Attest module | Done (pending on-device verification) | `mobile/ios/.../AppAttest.swift` + iOS branch of `getAttestationToken` (lazy register + assertion); iOS earning fires once on-device verification + the App Attest entitlement/`APP_ATTEST_APP_ID` are configured."

- [ ] **Step 4: `docs/01_development/06_api_and_websocket.md`** — in the App Attest endpoints area (added in Phase 2c), note: the iOS mobile client now registers via `POST /api/attestation/ios/challenge` + `/register` (lazily, once) and attaches `x-attestation-token` + `x-attestation-platform: ios` on `POST /api/duels/:id/answer`.

- [ ] **Step 5: Verify + commit**

Run (from `mobile/`): `npm test` → full suite green; `npx tsc --noEmit -p tsconfig.json` → 0; `npm run lint` → 0 errors (warnings ok).

```bash
git add mobile/README.md CLAUDE.md docs/
git commit -m "docs: RN iOS App Attest module + on-device verification checklist"
```

---

## Self-Review (completed)

**Spec coverage:** Unit 1 (Swift native module) → Task 3; Unit 2 (iOS attestation service: platform-aware return, iosAttestApi, lazy register, assertion cache, self-heal) → Tasks 1 (shape) + 2 (iOS); Unit 3 (duelApi wiring) → Task 1; testability split (JS jest + nonce vector vs manual on-device) → Tasks 2 + 4; docs → Task 4. All covered.

**Type consistency:** `AttestationResult {token, platform}` defined in Task 1, returned by both branches and consumed by `duelApi` (Task 1) + asserted in tests (Tasks 1, 2). `AppAttestNative` (`isSupported`/`generateKey`/`attest`/`generateAssertionToken`) defined in Task 2, matched by the Swift `@objc` method selectors + the `.m` `RCT_EXTERN_METHOD` signatures in Task 3 (`attest(keyId,challenge)`, `generateAssertionToken(keyId,userId,duelId)`). The AsyncStorage key `appattest_keyId:<userId>` is identical in the impl and tests. `INVALID_KEY` reject code is produced by the Swift `rejectError` (Task 3) and handled by the JS self-heal (Task 2). The nonce known-vector (`1Cu14ZShpzbB_n4Kr3Be7gIbZik6HO8Tg4zGu6oOL6s`) is the contract the Swift `base64url(SHA256("userId:duelId"))` must produce.

**Placeholder scan:** No TBD/TODO; every code step has complete code. The only "documented, not executed here" steps are the Xcode wiring (Task 3 Step 3) and the on-device checklist (Task 4) — inherent to native mobile, explicitly marked as the manual release gate, not placeholders.

**One cross-task note for the executor:** Task 2's iOS tests augment the `react-native` mock from Task 1's test file (`(NativeModules as any).AppAttest = …`). If the two describe blocks interfere (the Android block sets `Platform.OS='android'` in its `beforeEach`, the iOS block sets `'ios'`), keep them in the same file with their own `beforeEach`/`afterAll` resetting `Platform.OS`, as written. If jest module-state bleed appears, split the iOS tests into `attestation.ios.test.ts` with its own `jest.mock('react-native', …)` including both `PlayIntegrity` and `AppAttest`. Either is acceptable; the single-file form is the default.
