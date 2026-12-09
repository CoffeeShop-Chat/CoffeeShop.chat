import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';
import { getActiveServerInfo, isDefaultServer, loadActiveServerInfo } from './serverStore';
import { attestationAllowed } from '../utils/serverCopy';

const TTL_MS = 240_000; // 4 min — under the server's 5-min freshness window

export interface AttestationResult {
  token: string;
  platform: 'android' | 'ios';
}

interface PlayIntegrityNative {
  requestIntegrityToken(userId: string, duelId: string): Promise<string>;
}
const playIntegrity: PlayIntegrityNative | undefined = (NativeModules as any).PlayIntegrity;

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

// Per-duel token cache (Android Play Integrity token OR, later, iOS assertion token),
// keyed by duelId. A device is only one platform, so there's no cross-platform collision.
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
  // Where the server does not verify attestation there is nothing to earn, so
  // nothing is sent: no token on the answer, and no iOS key registration either.
  if (!(await earningSupported())) return null;
  if (Platform.OS === 'android') return androidToken(userId, duelId);
  if (Platform.OS === 'ios') return iosToken(userId, duelId);
  return null;
}

/** The default server: yes, as before. Any other: only when it says Bean earning is on. */
async function earningSupported(): Promise<boolean> {
  if (isDefaultServer()) return true;
  return attestationAllowed(false, getActiveServerInfo() ?? (await loadActiveServerInfo()));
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

/** Clear the per-duel token cache (tests / explicit invalidation). */
export function clearAttestationCache(duelId?: string): void {
  if (duelId) {
    cache.delete(duelId);
  } else {
    cache.clear();
    iosSupported = undefined;
    registering.clear();
  }
}
