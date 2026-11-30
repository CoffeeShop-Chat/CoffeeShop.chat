import type { AttestationVerifier, AttestationPlatform } from "./attestation";
import { GoogleAuth } from "google-auth-library";

/** The fields of Google's decoded Play Integrity payload (`tokenPayloadExternal`)
 *  that we evaluate. Optional/loose because Google may omit fields for invalid tokens. */
export interface DecodedIntegrityPayload {
  requestDetails?: { requestPackageName?: string; nonce?: string; timestampMillis?: string };
  appIntegrity?: { appRecognitionVerdict?: string };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
}

export type IntegrityDecode = (token: string) => Promise<DecodedIntegrityPayload>;

const FRESH_MS = 5 * 60 * 1000;

/** Real Android attestation: decode the token (via Google, injected) and accept
 *  only a genuine, Play-recognized, device-integrity-meeting app instance whose
 *  token is bound to the expected (userId,duelId) nonce and is fresh. Fail closed.
 *
 *  REPLAY SAFETY: the nonce is the deterministic SHA-256(userId:duelId) (no
 *  server-issued single-use challenge). Replaying a valid token only ever re-marks
 *  the same (user, duel) — which is harmless because earning is idempotent
 *  (set-once earnAttested + per-duel ledger unique key + race-safe completion).
 *  If a future change makes earnAttested gate anything NON-idempotent or per-answer,
 *  add a single-use token store here — the token itself is not one-shot. */
export class PlayIntegrityVerifier implements AttestationVerifier {
  constructor(private readonly opts: { packageName: string; decode: IntegrityDecode }) {}

  async verify(token: string, platform: AttestationPlatform, _userId: string, nonce: string): Promise<boolean> {
    if (platform !== "android") return false; // iOS App Attest is Phase 2c
    let p: DecodedIntegrityPayload;
    try {
      p = await this.opts.decode(token);
    } catch (e) {
      console.warn("[attestation] Play Integrity decode failed:", (e as Error).message);
      return false; // fail closed
    }
    const rd = p.requestDetails, ai = p.appIntegrity, di = p.deviceIntegrity;
    if (!rd || rd.requestPackageName !== this.opts.packageName) return false;
    if (rd.nonce !== nonce) return false;
    const ts = Number(rd.timestampMillis);
    if (!Number.isFinite(ts) || Date.now() - ts > FRESH_MS || ts - Date.now() > FRESH_MS) return false;
    if (ai?.appRecognitionVerdict !== "PLAY_RECOGNIZED") return false;
    if (!di?.deviceRecognitionVerdict?.includes("MEETS_DEVICE_INTEGRITY")) return false;
    return true;
  }
}

/** Builds the real `decode` that calls Google's Play Integrity API to decode a
 *  token server-side. Thin glue — not unit-tested against live Google; the policy
 *  in PlayIntegrityVerifier is what tests cover. */
export function makeGooglePlayIntegrityDecode(serviceAccountJson: string, packageName: string): IntegrityDecode {
  const credentials = JSON.parse(serviceAccountJson);
  const auth = new GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/playintegrity"] });
  const url = `https://playintegrity.googleapis.com/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken`;
  return async (token: string): Promise<DecodedIntegrityPayload> => {
    const client = await auth.getClient();
    const res = await client.request<any>({ url, method: "POST", data: { integrity_token: token } });
    return (res.data as { tokenPayloadExternal?: DecodedIntegrityPayload })?.tokenPayloadExternal ?? {};
  };
}
