// Apple App Attest — thin library glue + settable route config (Phase 2c).
//
// This is the live-Apple seam: the analog of `makeGooglePlayIntegrityDecode`
// (server/playIntegrityVerifier.ts). The ATTESTATION / cert-chain-to-Apple's-root
// path is delegated to `node-app-attest` and is NOT unit-testable offline — there
// is no way to mint a genuine attestation without a real Secure-Enclave device.
// However, the in-house ASSERTION verification below (`verifyAssertion`) is our own
// security-critical crypto (CBOR decode + ECDSA verify over the nonce + RP-ID /
// counter checks), so it IS unit-tested offline against a locally-generated P-256
// key in tests/unit/appleAppAttestAssertion.test.ts. The POLICY (app-id match,
// nonce binding, counter rollback, user-binding) lives in AppAttestVerifier
// (server/appAttestVerifier.ts) and IS unit-tested with injected fakes. A manual
// on-device checklist is the release gate for the attestation path of this file.
//
// LIBRARY CHOICE — `node-app-attest`:
//   Chosen over `appattest-checker-node` because it is more recently maintained
//   (npm last modified 2026-02 vs 2024-10), is MIT-licensed, ships TypeScript
//   declarations, pins the current Apple App Attest Root CA, and implements ALL
//   nine of Apple's attestation validation steps (CBOR decode, X.509 chain to the
//   pinned root, nonce == SHA-256(authData || SHA-256(challenge)), rpIdHash ==
//   SHA-256(appId), keyId == SHA-256(leaf public key), counter == 0, aaguid
//   dev/prod gate, credentialId == keyId). We delegate the security-critical
//   ATTESTATION path (cert-chain-to-Apple's-root) entirely to it. We did NOT need
//   the `cbor` + `@peculiar/x509` hand-rolled fallback for attestation.
//
// ASSERTION path — why a small in-house verify instead of the library's
// `verifyAssertion`:
//   The library's `verifyAssertion` takes the RAW client data (`payload`) and
//   computes `clientDataHash = SHA-256(payload)` itself. Our contract
//   (`VerifyAssertion`, server/appAttestVerifier.ts) hands us the ALREADY-hashed
//   `clientDataHash = SHA-256(nonce)` (computed once in AppAttestVerifier; the iOS
//   device signs over that same value). We cannot invert the hash to recover a
//   `payload` the library would re-hash to the same digest, so feeding it the
//   pre-hashed value would double-hash and never verify. We therefore reproduce
//   the library's exact assertion algorithm here against the pre-hashed
//   `clientDataHash`. This is NOT hand-rolling the cert chain — it is a standard
//   CBOR decode + ECDSA signature verify over a nonce + RP-ID/counter check using
//   node `crypto` and the same vetted `cbor` decoder the library uses.

import { createHash, createVerify } from "crypto";
// `cbor` is CommonJS; its ESM interop exposes `decodeAllSync` only off the default
// export (no named ESM export), so import the default and read the method — the
// same shape `node-app-attest` itself uses internally.
import cbor from "cbor";
// `node-app-attest` ships `verifyAttestation(params: any) => { keyId, publicKey,
// receipt, environment }`. Its param/return types are loose (`any`), so we keep
// the library call internals loosely typed and surface a precise wrapper below.
import { verifyAttestation as libVerifyAttestation } from "node-app-attest";
import type { VerifyAssertion } from "./appAttestVerifier";

/** Library-backed, injected. Verifies the attestation cert chain to Apple's App
 *  Attest root, the nonce (derived from the challenge), the App ID / RP-ID and the
 *  keyId. Throws on any failure; returns the attested public key + initial counter. */
export type VerifyAttestation = (args: {
  attestation: string;
  keyId: string;
  challenge: string;
  expectedAppId: string;
}) => Promise<{ publicKey: string; signCount: number }>;

/** Split `<TeamID>.<bundleId>` (e.g. `ABCDE12345.chat.coffeeshop.app`) into the
 *  team identifier + bundle identifier the library wants separately. The team ID
 *  is the part before the FIRST dot; the bundle ID is everything after (bundle IDs
 *  contain dots). Throws if `appId` has no dot — a misconfiguration we want loud. */
function splitAppId(appId: string): { teamIdentifier: string; bundleIdentifier: string } {
  const dot = appId.indexOf(".");
  if (dot <= 0 || dot === appId.length - 1) {
    throw new Error(`invalid APP_ATTEST_APP_ID "${appId}" — expected "<TeamID>.<bundleId>"`);
  }
  return { teamIdentifier: appId.slice(0, dot), bundleIdentifier: appId.slice(dot + 1) };
}

/** Build the real Apple-backed verifiers. Adapts `node-app-attest` (attestation)
 *  and node `crypto` + `cbor` (assertion, pre-hashed clientDataHash) to the fixed
 *  VerifyAttestation / VerifyAssertion shapes. Not unit-tested against live Apple
 *  (mirrors makeGooglePlayIntegrityDecode). */
export function makeAppleAppAttest(
  appId: string,
  opts: { allowDevelopment: boolean },
): { verifyAttestation: VerifyAttestation; verifyAssertion: VerifyAssertion } {
  const { teamIdentifier, bundleIdentifier } = splitAppId(appId);

  const verifyAttestation: VerifyAttestation = async ({
    attestation,
    keyId,
    challenge,
    expectedAppId,
  }) => {
    // Defensive: the config's appId is the source of truth; reject a caller that
    // somehow asks us to attest against a different App ID than we're built for.
    if (expectedAppId !== appId) {
      throw new Error("expectedAppId does not match configured App Attest appId");
    }
    // Library verifies steps 1–9 (cert chain to Apple's root, nonce, rpIdHash,
    // keyId, counter==0, aaguid dev/prod gate, credentialId) and THROWS on any
    // failure. It returns publicKey as a stable SPKI PEM string — exactly the
    // string we store and later hand back to verifyAssertion (round-trip safe).
    const result = libVerifyAttestation({
      attestation: Buffer.from(attestation, "base64"),
      challenge,
      keyId,
      bundleIdentifier,
      teamIdentifier,
      allowDevelopmentEnvironment: opts.allowDevelopment,
    }) as { publicKey: unknown };

    const publicKey = String(result.publicKey); // SPKI PEM
    return { publicKey, signCount: 0 }; // Apple requires the attested counter to be 0
  };

  // Assertion verify against a PRE-HASHED clientDataHash. Mirrors
  // node-app-attest's verifyAssertion, minus its internal SHA-256(payload) step
  // (we already hold clientDataHash). publicKey arrives as the SPKI PEM string we
  // stored at registration; node's createVerify accepts a PEM string directly.
  const verifyAssertion: VerifyAssertion = async ({ assertion, publicKey, clientDataHash, expectedAppId }) => {
    let decoded: { signature?: unknown; authenticatorData?: unknown };
    try {
      decoded = cbor.decodeAllSync(Buffer.from(assertion, "base64"))[0] as typeof decoded;
    } catch {
      throw new Error("invalid assertion");
    }

    const signature = decoded?.signature;
    const authenticatorData = decoded?.authenticatorData;
    if (!Buffer.isBuffer(signature) || !Buffer.isBuffer(authenticatorData)) {
      throw new Error("invalid assertion");
    }

    // nonce = SHA-256(authenticatorData || clientDataHash); verify the ECDSA
    // signature over it with the stored public key.
    const nonce = createHash("sha256").update(Buffer.concat([authenticatorData, clientDataHash])).digest();
    const verifier = createVerify("SHA256");
    verifier.update(nonce);
    if (!verifier.verify(publicKey, signature)) {
      throw new Error("invalid signature");
    }

    // rpIdHash (first 32 bytes of authData) == SHA-256(<TeamID>.<bundleId>).
    const appIdHash = createHash("sha256").update(expectedAppId).digest("base64");
    if (authenticatorData.subarray(0, 32).toString("base64") !== appIdHash) {
      throw new Error("appId does not match");
    }

    // Counter is the big-endian uint32 at offset 33. AppAttestVerifier enforces
    // monotonicity (rollback detection) against the stored signCount.
    // Deliberately readUInt32BE (unsigned): the counter is an unsigned 32-bit value
    // and must never be read as signed — do NOT change to readInt32BE.
    const signCount = authenticatorData.subarray(33, 37).readUInt32BE();
    return { signCount };
  };

  return { verifyAttestation, verifyAssertion };
}

/** Settable App Attest config for the registration routes .
 *  initAttestation() installs the real one when APP_ATTEST_APP_ID is set; tests inject a fake;
 *  null => not configured (routes return 503). */
export interface AppAttestConfig {
  appId: string;
  verifyAttestation: VerifyAttestation;
}

let appAttestConfig: AppAttestConfig | null = null;
export function getAppAttestConfig(): AppAttestConfig | null {
  return appAttestConfig;
}
export function setAppAttestConfig(c: AppAttestConfig | null): void {
  appAttestConfig = c;
} // factory / tests
