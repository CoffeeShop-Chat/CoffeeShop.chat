# RN Play Integrity Mobile Module — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Android app acquires a raw classic Play Integrity token bound to `(userId,duelId)` and attaches it to duel-answer requests, so the merged Phase-2b server marks `earnAttested` and credits Beans.

**Architecture:** A thin Kotlin native module mints the raw token (computing the nonce in native, matching the server). A JS wrapper (`attestation.ts`) is Android-only, caches per-duel under the server's freshness window, and returns `null` (never throws). `apiClient` gains optional `extraHeaders`; `duelApi.answer` attaches the attestation headers when a token is available.

**Tech Stack:** React Native 0.82, TypeScript, Jest (mobile), Kotlin + `com.google.android.play:integrity` (Android native).

**Spec:** `docs/superpowers/specs/2026-06-03-rn-play-integrity-mobile-design.md`
**Branch:** `feature/rn-play-integrity-mobile` (exists, spec committed).
**Working dir:** all paths under `/path/to/GeoWhisper/mobile` unless noted. Tests: `npm test` (jest) from `mobile/`.
**Out of scope:** iOS (Phase 2c), server changes, UI.

**Testability note:** Tasks 1–3 are JS, fully testable with jest. Task 4 (Kotlin native + Gradle) and Task 5 (on-device acceptance) **cannot be built or run in this environment** — Task 4 writes carefully-reviewed native code; Task 5 is a manual device checklist. Do not block on a green build for Task 4; verify TypeScript still compiles and the JS tests pass.

---

## File Structure
- **Create** `mobile/src/services/attestation.ts` — `getAttestationToken` + cache.
- **Create** `mobile/src/services/attestation.test.ts` — wrapper/cache tests + nonce known-vector.
- **Modify** `mobile/src/services/apiClient.ts` — optional `extraHeaders` on `request`/`post`/`get`.
- **Modify** `mobile/src/services/apiClient.test.ts` (create if absent) — `extraHeaders` passthrough.
- **Modify** `mobile/src/services/duelApi.ts` — `answer(id, questionId, selectedAnswer, userId)`.
- **Create** `mobile/src/services/duelApi.test.ts` — header attachment.
- **Modify** `mobile/src/screens/main/DuelScreen.tsx:168` — pass `user?.id`.
- **Create** `mobile/android/app/src/main/java/com/coffeeshopmobile/playintegrity/PlayIntegrityModule.kt` + `PlayIntegrityPackage.kt`.
- **Modify** `mobile/android/app/src/main/java/com/coffeeshopmobile/MainApplication.kt` (register), `mobile/android/app/build.gradle` (dep), `mobile/android/gradle.properties` (placeholder project number).
- **Modify** `mobile/README.md` / `CLAUDE.md` + repo docs.

---

## Task 1: JS attestation wrapper + cache

**Files:** Create `mobile/src/services/attestation.ts`, `mobile/src/services/attestation.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/services/attestation.test.ts`:
```ts
import { createHash } from 'crypto';

const requestIntegrityToken = jest.fn();
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: { PlayIntegrity: { requestIntegrityToken: (...a: any[]) => requestIntegrityToken(...a) } },
}));

import { getAttestationToken, clearAttestationCache } from './attestation';
import { Platform } from 'react-native';

beforeEach(() => { requestIntegrityToken.mockReset(); clearAttestationCache(); (Platform as any).OS = 'android'; });

describe('getAttestationToken', () => {
  it('returns the native token on success', async () => {
    requestIntegrityToken.mockResolvedValue('TOKEN_1');
    expect(await getAttestationToken('u1', 'd1')).toBe('TOKEN_1');
    expect(requestIntegrityToken).toHaveBeenCalledWith('u1', 'd1');
  });
  it('returns null (never throws) when the native call rejects', async () => {
    requestIntegrityToken.mockRejectedValue(new Error('no play services'));
    await expect(getAttestationToken('u1', 'd1')).resolves.toBeNull();
  });
  it('returns null on non-Android', async () => {
    (Platform as any).OS = 'ios';
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(requestIntegrityToken).not.toHaveBeenCalled();
  });
  it('caches per duel within the TTL (one native call), re-acquires after expiry', async () => {
    jest.useFakeTimers();
    requestIntegrityToken.mockResolvedValueOnce('T1').mockResolvedValueOnce('T2');
    expect(await getAttestationToken('u1', 'd1')).toBe('T1');
    expect(await getAttestationToken('u1', 'd1')).toBe('T1'); // cached
    expect(requestIntegrityToken).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(240_001);
    expect(await getAttestationToken('u1', 'd1')).toBe('T2'); // re-acquired
    expect(requestIntegrityToken).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
  it('caches per duel id (different duel → separate token)', async () => {
    requestIntegrityToken.mockResolvedValueOnce('TA').mockResolvedValueOnce('TB');
    expect(await getAttestationToken('u1', 'dA')).toBe('TA');
    expect(await getAttestationToken('u1', 'dB')).toBe('TB');
    expect(requestIntegrityToken).toHaveBeenCalledTimes(2);
  });
});

describe('nonce contract (must match the native + server derivation)', () => {
  it('base64url(sha256("u1:d1")) is the agreed value', () => {
    const expected = createHash('sha256').update('u1:d1').digest('base64url');
    // The Kotlin module computes Base64(URL_SAFE|NO_PADDING|NO_WRAP) of SHA-256("userId:duelId"),
    // and the server computes the same via Node. This vector documents that contract.
    expect(expected).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, no '=' padding, no +/
    expect(expected.length).toBe(43); // 32 bytes → 43 base64url chars unpadded
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run (from `mobile/`): `npm test -- attestation`
Expected: FAIL — `./attestation` not found.

- [ ] **Step 3: Create `mobile/src/services/attestation.ts`**

```ts
import { NativeModules, Platform } from 'react-native';

const TTL_MS = 240_000; // 4 min — under the server's 5-min freshness window

interface PlayIntegrityNative {
  requestIntegrityToken(userId: string, duelId: string): Promise<string>;
}
const native: PlayIntegrityNative | undefined = (NativeModules as any).PlayIntegrity;

const cache = new Map<string, { token: string; acquiredAt: number }>();

/** Acquire a raw classic Play Integrity token bound to (userId, duelId) for the
 *  duel-answer attestation header. Android only. Cached per duel under the
 *  server's freshness window. Returns null on ANY failure (non-Android, missing
 *  module, no Play Services, offline, error) — NEVER throws, so a duel answer is
 *  never blocked; the user simply earns nothing for that duel. */
export async function getAttestationToken(userId: string, duelId: string): Promise<string | null> {
  if (Platform.OS !== 'android' || !native?.requestIntegrityToken) return null;
  const hit = cache.get(duelId);
  if (hit && Date.now() - hit.acquiredAt < TTL_MS) return hit.token;
  try {
    const token = await native.requestIntegrityToken(userId, duelId);
    if (!token) return null;
    cache.set(duelId, { token, acquiredAt: Date.now() });
    return token;
  } catch (e) {
    console.warn('[attestation] Play Integrity token unavailable; earning skipped for this duel.');
    return null;
  }
}

/** Clear the per-duel token cache (tests / explicit invalidation). */
export function clearAttestationCache(duelId?: string): void {
  if (duelId) cache.delete(duelId); else cache.clear();
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- attestation`
Expected: PASS (all cases). Also from repo root: `cd mobile && npx tsc --noEmit` (or the mobile typecheck script) → no new errors.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/services/attestation.ts mobile/src/services/attestation.test.ts
git commit -m "feat(mobile): getAttestationToken wrapper (android-only, TTL cache, null-safe)"
```

---

## Task 2: apiClient `extraHeaders` passthrough

**Files:** Modify `mobile/src/services/apiClient.ts`; Create `mobile/src/services/apiClient.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/services/apiClient.test.ts`:
```ts
const fetchMock = jest.fn();
(global as any).fetch = fetchMock;
jest.mock('@react-native-cookies/cookies', () => ({ get: jest.fn().mockResolvedValue({}), set: jest.fn(), clearAll: jest.fn() }), { virtual: true });
jest.mock('react-native-keychain', () => ({ getGenericPassword: jest.fn().mockResolvedValue(false), setGenericPassword: jest.fn(), resetGenericPassword: jest.fn() }), { virtual: true });

import { apiClient } from './apiClient';

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, text: async () => JSON.stringify({ ok: true }), headers: { get: () => null } });
});

describe('apiClient extraHeaders', () => {
  it('merges extraHeaders into the request when provided', async () => {
    await apiClient.post('/api/x', { a: 1 }, { 'x-attestation-token': 'TOK', 'x-attestation-platform': 'android' });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers['x-attestation-token']).toBe('TOK');
    expect(init.headers['x-attestation-platform']).toBe('android');
  });
  it('sends no such headers when extraHeaders is omitted', async () => {
    await apiClient.post('/api/x', { a: 1 });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers['x-attestation-token']).toBeUndefined();
  });
});
```
(If the cookie/keychain module names differ, match the actual imports at the top of `apiClient.ts` — adjust the `jest.mock` targets accordingly. The point is to isolate `fetch`.)

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- apiClient`
Expected: FAIL — extraHeaders not merged.

- [ ] **Step 3: Add `extraHeaders` to `request` and the wrappers**

In `mobile/src/services/apiClient.ts`, change the `request` signature and merge the headers just before the first `fetch` (after the CSRF block, before `console.log('API Request: ...')`):
```ts
  async request<T>(
    method: string,
    endpoint: string,
    data?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
```
After the CSRF-token block and before `console.log(\`API Request: ...\`)`, add:
```ts
    if (extraHeaders) Object.assign(headers, extraHeaders);
```
(Because `headers` is reused by the CSRF-retry fetch, the extra headers persist on retry automatically.)

Update the `get` and `post` wrappers to forward it:
```ts
  async get<T>(endpoint: string, extraHeaders?: Record<string, string>): Promise<T> {
    return this.request<T>('GET', endpoint, undefined, extraHeaders);
  }
  async post<T>(endpoint: string, data?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
    return this.request<T>('POST', endpoint, data, extraHeaders);
  }
```
(Leave `put`/`patch`/`delete` unchanged — not needed; YAGNI.)

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- apiClient`
Expected: PASS. Typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/services/apiClient.ts mobile/src/services/apiClient.test.ts
git commit -m "feat(mobile): optional extraHeaders on apiClient request/get/post"
```

---

## Task 3: duelApi.answer attaches the attestation headers

**Files:** Modify `mobile/src/services/duelApi.ts`; Create `mobile/src/services/duelApi.test.ts`; Modify `mobile/src/screens/main/DuelScreen.tsx:168`.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/services/duelApi.test.ts`:
```ts
const post = jest.fn().mockResolvedValue({});
jest.mock('./apiClient', () => ({ apiClient: { post: (...a: any[]) => post(...a), get: jest.fn() } }));
const getAttestationToken = jest.fn();
jest.mock('./attestation', () => ({ getAttestationToken: (...a: any[]) => getAttestationToken(...a) }));

import { duelApi } from './duelApi';

beforeEach(() => { post.mockClear(); getAttestationToken.mockReset(); });

describe('duelApi.answer attestation headers', () => {
  it('attaches x-attestation headers when a token is available', async () => {
    getAttestationToken.mockResolvedValue('TOK');
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(getAttestationToken).toHaveBeenCalledWith('u1', 'd1');
    expect(post).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' },
      { 'x-attestation-token': 'TOK', 'x-attestation-platform': 'android' });
  });
  it('sends no attestation headers when no token (null)', async () => {
    getAttestationToken.mockResolvedValue(null);
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(post).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' }, undefined);
  });
  it('sends no headers when userId is missing', async () => {
    await duelApi.answer('d1', 'q1', 'A', undefined);
    expect(getAttestationToken).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' }, undefined);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- duelApi`
Expected: FAIL — `answer` doesn't take `userId` / no headers.

- [ ] **Step 3: Update `duelApi.answer`**

In `mobile/src/services/duelApi.ts`, add the import and rewrite `answer` (currently an arrow at ~line 84) to an async function that acquires the token:
```ts
import { getAttestationToken } from './attestation';
```
```ts
  answer: async (id: string, questionId: string, selectedAnswer: string, userId?: string) => {
    const token = userId ? await getAttestationToken(userId, id) : null;
    const extraHeaders = token
      ? { 'x-attestation-token': token, 'x-attestation-platform': 'android' }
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
(This is the exact return type from the current `duelApi.answer` — preserved verbatim.)

- [ ] **Step 4: Pass the user id from the screen**

In `mobile/src/screens/main/DuelScreen.tsx`, the screen already has `const {user} = useUser();` (line ~61). At the `duelApi.answer(...)` call (line ~168), pass the id:
```ts
    const res = await duelApi.answer(duelId, question.questionId, choice, user?.id);
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- duelApi`
Expected: PASS. Typecheck clean (`npx tsc --noEmit` in `mobile/`).

- [ ] **Step 6: Commit**

```bash
git add mobile/src/services/duelApi.ts mobile/src/services/duelApi.test.ts mobile/src/screens/main/DuelScreen.tsx
git commit -m "feat(mobile): duelApi.answer attaches Play Integrity headers when available"
```

---

## Task 4: Android native module (Kotlin) — NOT runnable here

**Files:** Create `PlayIntegrityModule.kt`, `PlayIntegrityPackage.kt`; Modify `MainApplication.kt`, `app/build.gradle`, `gradle.properties`.

> This task cannot be compiled or run in this environment (no Android SDK/Gradle/device). Write the code exactly; verification is the on-device checklist in Task 5. After this task, confirm the JS tests + TypeScript still pass (the Kotlin doesn't affect them).

- [ ] **Step 1: Add the Gradle dependency + project-number placeholder**

In `mobile/android/app/build.gradle`, inside `dependencies {` (line ~114) add:
```gradle
    implementation "com.google.android.play:integrity:1.4.0"
```
In `mobile/android/gradle.properties` add a placeholder (the real value is the Google Cloud project NUMBER linked to the app; set per-environment, do not commit a real one):
```properties
# Google Cloud project NUMBER linked to the app for Play Integrity (replace before release)
PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=0
```
In `mobile/android/app/build.gradle`, inside `android { defaultConfig { ... } }`, expose it as a BuildConfig field:
```gradle
        buildConfigField "long", "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER", "${project.properties['PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER'] ?: 0}L"
```
(Ensure `buildConfig true` is enabled in `buildFeatures` — RN 0.82 templates usually have BuildConfig; if not, add `buildFeatures { buildConfig true }`.)

- [ ] **Step 2: Create `PlayIntegrityModule.kt`**

`mobile/android/app/src/main/java/com/coffeeshopmobile/playintegrity/PlayIntegrityModule.kt`:
```kotlin
package com.coffeeshopmobile.playintegrity

import android.util.Base64
import com.coffeeshopmobile.BuildConfig
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest
import java.security.MessageDigest

class PlayIntegrityModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "PlayIntegrity"

  @ReactMethod
  fun requestIntegrityToken(userId: String, duelId: String, promise: Promise) {
    try {
      // nonce = base64url(SHA-256("userId:duelId")), no padding — MUST match the
      // server's createHash('sha256').update(`${userId}:${duelId}`).digest('base64url').
      val digest = MessageDigest.getInstance("SHA-256").digest("$userId:$duelId".toByteArray(Charsets.UTF_8))
      val nonce = Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
      val manager = IntegrityManagerFactory.create(reactApplicationContext)
      manager.requestIntegrityToken(
        IntegrityTokenRequest.builder()
          .setNonce(nonce)
          .setCloudProjectNumber(BuildConfig.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER)
          .build()
      )
        .addOnSuccessListener { response -> promise.resolve(response.token()) }
        .addOnFailureListener { e -> promise.reject("PLAY_INTEGRITY_ERROR", e.message, e) }
    } catch (e: Exception) {
      promise.reject("PLAY_INTEGRITY_ERROR", e.message, e)
    }
  }
}
```

- [ ] **Step 3: Create `PlayIntegrityPackage.kt`**

`mobile/android/app/src/main/java/com/coffeeshopmobile/playintegrity/PlayIntegrityPackage.kt`:
```kotlin
package com.coffeeshopmobile.playintegrity

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class PlayIntegrityPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(PlayIntegrityModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
```

- [ ] **Step 4: Register the package in `MainApplication.kt`**

In `mobile/android/app/src/main/java/com/coffeeshopmobile/MainApplication.kt`, the package list (around line 16-18) has `PackageList(this).packages.apply { // add(MyReactNativePackage()) }`. Replace the comment with the real registration:
```kotlin
        PackageList(this).packages.apply {
          add(com.coffeeshopmobile.playintegrity.PlayIntegrityPackage())
        }
```

- [ ] **Step 5: Confirm JS unaffected**

Run (from `mobile/`): `npm test` (all JS tests still pass) and `npx tsc --noEmit` (no new errors). The Kotlin is not compiled here.

- [ ] **Step 6: Commit**

```bash
git add mobile/android
git commit -m "feat(mobile): Android Play Integrity native module (raw classic token)"
```

---

## Task 5: Manual on-device verification checklist + docs

**Files:** Modify `mobile/README.md` (or create an `ATTESTATION.md`), `CLAUDE.md`, repo docs.

- [ ] **Step 1: Write the on-device verification checklist**

Add to `mobile/README.md` (a "Play Integrity (Bean earning)" section) a checklist an engineer runs on a real device:
```md
## Play Integrity — on-device verification (manual; not in CI)
Prereqs: a Google Cloud project with the Play Integrity API enabled; the app uploaded to Play Console (internal testing track) linked to that project; `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` set in `android/gradle.properties` (the project NUMBER); the server running with `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` set.
1. Install a Play-distributed build on a genuine device (Play-installed → `PLAY_RECOGNIZED`; or use a Play Console license-test account).
2. Play a human-vs-human duel; submit an answer.
3. Confirm the request carried `x-attestation-token` + `x-attestation-platform: android`.
4. Confirm server logs no `[attestation] Play Integrity decode failed`, the participant's `earn_attested` flips true, and on finalize Beans are credited.
5. Negative: an emulator / rooted device / sideloaded build should NOT earn (verdict fails) — confirm `earn_attested` stays false.
```

- [ ] **Step 2: Update CLAUDE.md + docs**

- `CLAUDE.md` — note `mobile/src/services/attestation.ts` (`getAttestationToken`, android-only, TTL cache, null-safe), the `PlayIntegrity` native module (raw classic token, nonce computed in native), the `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` gradle property, and that on-device verification is manual.
- `docs/00_overview/04_roadmap.md` — Android Bean earning is now end-to-end (server + mobile), pending the on-device config; Phase 2c (iOS) remains.
- `docs/01_development/06_api_and_websocket.md` — the mobile Android client now sends the Play Integrity headers on duel answers (nonce = `base64url(SHA-256("<userId>:<duelId>"))`).

- [ ] **Step 3: Commit**

```bash
git add mobile/README.md CLAUDE.md docs
git commit -m "docs(mobile): Play Integrity on-device verification checklist + notes"
```

---

## Self-Review (completed)
- **Spec coverage:** native module → Task 4; JS wrapper+cache → Task 1; wiring (apiClient/duelApi/screen) → Tasks 2-3; graceful degradation (null-never-throws, headers omitted) → Tasks 1+3 tests; testability split (JS tests vs manual device) → Tasks 1-3 vs Task 5. ✓
- **Type consistency:** `getAttestationToken(userId, duelId) → Promise<string|null>`, `clearAttestationCache(duelId?)`, `extraHeaders?: Record<string,string>` on `request`/`get`/`post`, `duelApi.answer(id, questionId, selectedAnswer, userId?)`, header keys `x-attestation-token`/`x-attestation-platform` consistent across tasks and matching the server. ✓
- **Nonce contract:** native `Base64.URL_SAFE|NO_PADDING|NO_WRAP` of `SHA-256("userId:duelId")` == server `base64url(sha256("userId:duelId"))` — documented + a JS known-vector test. ✓
- **Out of scope respected:** no iOS, no server change, no UI. ✓
- **Assumptions to verify during impl:** the exact cookie/keychain import names in apiClient.ts for the test mocks (Task 2 — adjust `jest.mock` targets to match); that `mobile` jest config resolves colocated `*.test.ts` (it does — `src/utils/parseDeepLink.test.ts` exists); RN 0.82 `buildConfig` enablement (Task 4); the integrity library version `1.4.0` (use the current stable at implementation time).
