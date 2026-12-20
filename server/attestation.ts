// Device-attestation seam. Phase 2a ships a stub; Phase 2b wires real Play
// Integrity (Android) and Phase 2c wires real App Attest (iOS). initAttestation()
// installs a CompositeAttestationVerifier that routes verify() by platform — no
// economy changes; the earn hook is unchanged across phases.
import { createHash } from "crypto";
import { PlayIntegrityVerifier, makeGooglePlayIntegrityDecode } from "./playIntegrityVerifier";
import { AppAttestVerifier, type AppAttestKeyStore } from "./appAttestVerifier";
import { makeAppleAppAttest, setAppAttestConfig } from "./appleAppAttest";
import { storage } from "./storage";

export type AttestationPlatform = "android" | "ios";

export interface AttestationVerifier {
  verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean>;
}

/** Dev/test stub. Accepts any non-empty token with a valid platform OUTSIDE
 *  production. FAILS CLOSED in production (always false): the stub is not a real
 *  attestation check, and Beans redeem to a paid entitlement, so earning must NOT
 *  be farmable via a spoofed header before a real verifier is wired.
 *  initAttestation() replaces this via setAttestationVerifier() with the real
 *  per-platform verifiers (Play Integrity / App Attest), which in production
 *  return true only for genuine devices. */
export class StubAttestationVerifier implements AttestationVerifier {
  async verify(token: string, platform: AttestationPlatform, _userId: string, _nonce: string): Promise<boolean> {
    if (process.env.NODE_ENV === "production") return false; // fail closed: no stub-gated earning in prod
    return typeof token === "string" && token.length > 0 && (platform === "android" || platform === "ios");
  }
}

/** Routes verify() by platform to the configured sub-verifier; fail-closed for a
 *  platform with no verifier. Lets the single global seam serve both platforms. */
export class CompositeAttestationVerifier implements AttestationVerifier {
  constructor(private readonly sub: { android?: AttestationVerifier; ios?: AttestationVerifier }) {}
  async verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean> {
    const v = platform === "android" ? this.sub.android : platform === "ios" ? this.sub.ios : undefined;
    if (!v) return false;
    return v.verify(token, platform, userId, nonce);
  }
}

/** The Play Integrity nonce binding an attestation token to one (user, duel).
 *  base64url(SHA-256("<userId>:<duelId>")), no padding. */
export function attestationNonce(userId: string, duelId: string): string {
  return createHash("sha256").update(`${userId}:${duelId}`).digest("base64url");
}

let verifier: AttestationVerifier = new StubAttestationVerifier();
export function getAttestationVerifier(): AttestationVerifier { return verifier; }
export function setAttestationVerifier(v: AttestationVerifier): void { verifiedRuns.clear(); verifier = v; } // Phase 2b / tests

/** True once a real verifier is installed (initAttestation(), or a test); false
 *  while the load-time stub is in place. Published as features.beanEarning. */
export function isAttestationConfigured(): boolean {
  return !(verifier instanceof StubAttestationVerifier);
}

/** Wire the real per-platform verifiers from env; install a composite. Leaves the
 *  fail-closed stub if neither platform is configured. Call once at startup. */
export function initAttestation(): void {
  let android: AttestationVerifier | undefined;
  let ios: AttestationVerifier | undefined;

  const sa = process.env.PLAY_INTEGRITY_SA_JSON;
  const pkg = process.env.ANDROID_PACKAGE_NAME;
  if (sa && pkg) {
    try {
      android = new PlayIntegrityVerifier({ packageName: pkg, decode: makeGooglePlayIntegrityDecode(sa, pkg) });
      console.log("[attestation] Play Integrity verifier active for", pkg);
    } catch (e) {
      console.error("[attestation] failed to init Play Integrity verifier; android stays fail-closed:", (e as Error).message);
    }
  }

  const appId = process.env.APP_ATTEST_APP_ID;
  if (appId) {
    try {
      const allowDevelopment = process.env.APP_ATTEST_ALLOW_DEVELOPMENT === "true" && process.env.NODE_ENV !== "production";
      const { verifyAttestation, verifyAssertion } = makeAppleAppAttest(appId, { allowDevelopment });
      const keyStore: AppAttestKeyStore = {
        get: (keyId) => storage.getAppAttestKey(keyId).then((k) => k ? { userId: k.userId, publicKey: k.publicKey, signCount: k.signCount } : undefined),
        advanceSignCount: (keyId, n) => storage.advanceAppAttestSignCount(keyId, n),
      };
      ios = new AppAttestVerifier({ appId, keyStore, verifyAssertion });
      setAppAttestConfig({ appId, verifyAttestation });
      console.log("[attestation] App Attest verifier active for", appId);
    } catch (e) {
      console.error("[attestation] failed to init App Attest verifier; ios stays fail-closed:", (e as Error).message);
    }
  }

  if (android || ios) {
    setAttestationVerifier(new CompositeAttestationVerifier({ android, ios }));
  } else if (process.env.NODE_ENV === "production") {
    console.warn("[attestation] no attestation verifier configured — Bean earning DISABLED.");
  }
}

if (process.env.NODE_ENV === "production") {
  console.warn("[attestation] StubAttestationVerifier active in production — Bean earning is DISABLED (fails closed) until initAttestation() wires a real Play Integrity (Android) / App Attest (iOS) verifier.");
}

// iOS assertions are single-use. The mobile app reuses one token throughout a
// short run. Check the identical, already-verified proof without advancing the
// assertion counter again. Never accept an account-wide "verified" flag.
const verifiedRuns = new Map<string, number>();
const proofLifetime = 240_000;
export async function verifyDuelProof(userId: string, duelId: string, platform?: string, token?: string) {
  if (!token || (platform !== "android" && platform !== "ios") || !isAttestationConfigured()) return false;
  const nonce = attestationNonce(userId, duelId);
  const key = createHash("sha256").update(nonce).update(platform).update(token).digest("hex");
  const now = Date.now();
  if ((verifiedRuns.get(key) ?? 0) > now) return true;
  try {
    if (!(await verifier.verify(token, platform, userId, nonce))) return false;
  } catch {
    return false;
  }
  if (verifiedRuns.size >= 5000) verifiedRuns.delete(verifiedRuns.keys().next().value!);
  const expiry = now + proofLifetime;
  verifiedRuns.set(key, expiry);
  setTimeout(() => {
    if (verifiedRuns.get(key) === expiry) verifiedRuns.delete(key);
  }, Math.max(0, expiry - Date.now())).unref();
  return true;
}
