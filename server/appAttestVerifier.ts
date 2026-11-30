import { createHash } from "crypto";
import type { AttestationVerifier, AttestationPlatform } from "./attestation";

/** The subset of a registered App Attest key the verifier needs. */
export interface AppAttestKeyStore {
  get(keyId: string): Promise<{ userId: string; publicKey: string; signCount: number } | undefined>;
  /** Advance to newCount. Returns false on rollback (new < stored) or missing key. */
  advanceSignCount(keyId: string, newCount: number): Promise<boolean>;
}

/** Library-backed, injected. Verifies the CBOR assertion's signature over
 *  clientDataHash with publicKey and checks the App ID / RP-ID. Throws on any
 *  invalid assertion; returns the assertion's signCount. */
export type VerifyAssertion = (args: {
  assertion: string;
  publicKey: string;
  clientDataHash: Buffer;
  expectedAppId: string;
}) => Promise<{ signCount: number }>;

/** Real iOS attestation (per-duel assertion). Mirrors PlayIntegrityVerifier:
 *  injected crypto, our policy, fail closed. REPLAY SAFETY (carried from 2b):
 *  the assertion binds to one (user, duel) via the nonce and earning is
 *  idempotent; the counter rollback check adds cloned-key detection. */
export class AppAttestVerifier implements AttestationVerifier {
  constructor(private readonly opts: { appId: string; keyStore: AppAttestKeyStore; verifyAssertion: VerifyAssertion }) {}

  async verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean> {
    if (platform !== "ios") return false;

    let keyId: string, assertion: string;
    try {
      const parsed = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
      keyId = parsed.keyId; assertion = parsed.assertion;
      if (typeof keyId !== "string" || typeof assertion !== "string") return false;
    } catch {
      return false; // unparseable token -> fail closed
    }

    // Fail CLOSED on ANY unexpected error (bad signature, app-id mismatch, or a
    // transient key-store/DB failure). Attestation is a best-effort side-channel:
    // a throw here must earn 0, never 500 the caller's answer submission.
    try {
      const key = await this.opts.keyStore.get(keyId);
      if (!key || key.userId !== userId) return false; // unknown key or borrowed from another user

      const clientDataHash = createHash("sha256").update(nonce).digest();
      const result = await this.opts.verifyAssertion({ assertion, publicKey: key.publicKey, clientDataHash, expectedAppId: this.opts.appId });

      return await this.opts.keyStore.advanceSignCount(keyId, result.signCount); // false on rollback
    } catch (e) {
      console.warn("[attestation] App Attest assertion verify failed:", (e as Error).message);
      return false;
    }
  }
}
