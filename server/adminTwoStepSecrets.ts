import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt } from "crypto";

/**
 * Keeps the admin second-step secrets unreadable at rest. The key is
 * ADMIN_TWO_STEP_KEY (64 hex characters) in the server's settings, never in the
 * database, so a copy of the database (a backup, a dump) holds no usable secret
 * or backup code.
 */

export type TwoStepKey =
  | { status: "set"; key: Buffer }
  | { status: "development"; key: Buffer }
  | { status: "missing" | "invalid"; key: null };

/** Used only outside production when no key is set, so local sign-in works out of the box. */
const DEVELOPMENT_KEY = createHash("sha256").update("coffeeshop development two-step key, never for production").digest();

export function resolveTwoStepKey(env: Record<string, string | undefined>): TwoStepKey {
  const raw = env.ADMIN_TWO_STEP_KEY?.trim();
  if (raw) {
    return /^[0-9a-fA-F]{64}$/.test(raw) ? { status: "set", key: Buffer.from(raw, "hex") } : { status: "invalid", key: null };
  }
  if (env.NODE_ENV === "production") return { status: "missing", key: null };
  return { status: "development", key: DEVELOPMENT_KEY };
}

export function encryptSecret(secret: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

export function decryptSecret(blob: string, key: Buffer): string {
  if (!blob.startsWith("v1:")) throw new Error("Unknown secret format");
  const raw = Buffer.from(blob.slice(3), "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

// No i, l, o, 0 or 1: they are easy to misread when copied by hand.
const BACKUP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const BACKUP_LENGTH = 8;
export const BACKUP_CODE_COUNT = 10;

export function formatBackupCode(normalized: string): string {
  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
}

export function generateBackupCodes(count = BACKUP_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    let code = "";
    for (let i = 0; i < BACKUP_LENGTH; i++) code += BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)];
    codes.add(formatBackupCode(code));
  }
  return Array.from(codes);
}

/** Lower case, spaces and dashes removed; null when it cannot be a backup code. */
export function normalizeBackupCode(text: string): string | null {
  const clean = text.toLowerCase().replace(/[\s-]/g, "");
  if (clean.length !== BACKUP_LENGTH) return null;
  for (const ch of clean) if (!BACKUP_ALPHABET.includes(ch)) return null;
  return clean;
}

export function hashBackupCode(normalized: string, key: Buffer): string {
  return createHmac("sha256", key).update(`backup-code:${normalized}`).digest("hex");
}

/** The startup log line. Names the setting, never its value. */
export function twoStepStartupLine(status: TwoStepKey["status"]): string {
  switch (status) {
    case "set":
      return "Admin two-step sign-in: key set (ADMIN_TWO_STEP_KEY)";
    case "development":
      return "Admin two-step sign-in: using the DEVELOPMENT key (set ADMIN_TWO_STEP_KEY before production)";
    case "invalid":
      return "Admin two-step sign-in: ADMIN_TWO_STEP_KEY is not 64 hex characters — ADMIN SIGN-IN IS OFF";
    case "missing":
      return "Admin two-step sign-in: ADMIN_TWO_STEP_KEY is not set — ADMIN SIGN-IN IS OFF";
  }
}
