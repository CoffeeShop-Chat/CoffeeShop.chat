import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { db } from "./db";
import { admins, adminBackupCodes, adminSessions, type Admin } from "@shared/schema";
import { generateTotpSecret, otpauthUrl, verifyTotp } from "./totp";
import {
  decryptSecret,
  encryptSecret,
  generateBackupCodes,
  hashBackupCode,
  normalizeBackupCode,
  resolveTwoStepKey,
  type TwoStepKey,
} from "./adminTwoStepSecrets";

/**
 * The admin panel's second sign-in step (TOTP), required for every admin.
 * Design: docs/superpowers/specs/2026-12-10-admin-two-step-signin-design.md.
 * Routes: server/adminTwoStepRoutes.ts. The session gate: server/adminAuth.ts.
 */

export const ISSUER = "CoffeeShop admin";
/** How long a session that has passed only the password stays usable. */
export const PENDING_SESSION_MS = 10 * 60 * 1000;
export const FULL_SESSION_MS = 24 * 60 * 60 * 1000;

/** Read per call, so a changed setting needs only a restart and tests can vary it. */
export function twoStepKey(): TwoStepKey {
  return resolveTwoStepKey(process.env);
}

function requireKey(): Buffer {
  const { key } = twoStepKey();
  if (!key) throw new Error("ADMIN_TWO_STEP_KEY is not set or not valid");
  return key;
}

export interface EnrolmentDetails {
  secret: string;
  otpauthUrl: string;
  qrSvg: string;
}

/** Makes a new secret and keeps it as pending until a code from it is confirmed. */
export async function startPendingSecret(admin: Pick<Admin, "id" | "email">): Promise<EnrolmentDetails> {
  const secret = generateTotpSecret();
  await db.update(admins).set({ twoStepPendingSecret: encryptSecret(secret, requireKey()) }).where(eq(admins.id, admin.id));
  const url = otpauthUrl(secret, admin.email, ISSUER);
  const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { secret, otpauthUrl: url, qrSvg };
}

/**
 * Checks a code from the admin's current app. On success the step is recorded
 * atomically, so two requests racing with the same code cannot both pass.
 */
export async function checkCurrentCode(admin: Admin, code: string): Promise<boolean> {
  if (!admin.twoStepSecret) return false;
  const result = verifyTotp(decryptSecret(admin.twoStepSecret, requireKey()), code, { lastStep: admin.twoStepLastStep });
  if (!result.ok) return false;
  return recordStep(admin.id, result.step);
}

async function recordStep(adminId: string, step: number): Promise<boolean> {
  const updated = await db
    .update(admins)
    .set({ twoStepLastStep: step })
    .where(and(eq(admins.id, adminId), or(isNull(admins.twoStepLastStep), lt(admins.twoStepLastStep, step))))
    .returning({ id: admins.id });
  return updated.length === 1;
}

/**
 * Confirms the pending secret with a code from the new app and makes it the
 * admin's secret. "A code works once" is per secret, so the old secret's last
 * step does not apply to the new one. Returns new backup codes on first set-up
 * (`withBackupCodes`), or an empty list when moving to a new phone.
 */
export async function confirmPendingSecret(
  admin: Admin,
  code: string,
  { withBackupCodes }: { withBackupCodes: boolean },
): Promise<{ ok: true; backupCodes: string[] } | { ok: false }> {
  if (!admin.twoStepPendingSecret) return { ok: false };
  const key = requireKey();
  const result = verifyTotp(decryptSecret(admin.twoStepPendingSecret, key), code);
  if (!result.ok) return { ok: false };
  const backupCodes = withBackupCodes ? generateBackupCodes() : [];
  await db.transaction(async (tx) => {
    await tx
      .update(admins)
      .set({
        twoStepSecret: admin.twoStepPendingSecret,
        twoStepPendingSecret: null,
        twoStepEnabledAt: admin.twoStepEnabledAt ?? new Date(),
        twoStepLastStep: result.step,
      })
      .where(eq(admins.id, admin.id));
    if (withBackupCodes) await replaceCodes(tx, admin.id, backupCodes, key);
  });
  return { ok: true, backupCodes };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function replaceCodes(tx: Tx, adminId: string, codes: string[], key: Buffer): Promise<void> {
  await tx.delete(adminBackupCodes).where(eq(adminBackupCodes.adminId, adminId));
  await tx.insert(adminBackupCodes).values(
    codes.map((code) => ({ adminId, codeHash: hashBackupCode(normalizeBackupCode(code)!, key) })),
  );
}

/** New backup codes; the old ones stop working. */
export async function regenerateBackupCodes(adminId: string): Promise<string[]> {
  const codes = generateBackupCodes();
  const key = requireKey();
  await db.transaction(async (tx) => replaceCodes(tx, adminId, codes, key));
  return codes;
}

/** Marks a backup code used; true only for an unused code of this admin. Atomic. */
export async function useBackupCode(adminId: string, typed: string): Promise<boolean> {
  const normalized = normalizeBackupCode(typed);
  if (!normalized) return false;
  const used = await db
    .update(adminBackupCodes)
    .set({ usedAt: new Date() })
    .where(and(
      eq(adminBackupCodes.adminId, adminId),
      eq(adminBackupCodes.codeHash, hashBackupCode(normalized, requireKey())),
      isNull(adminBackupCodes.usedAt),
    ))
    .returning({ id: adminBackupCodes.id });
  return used.length === 1;
}

export async function unusedBackupCodeCount(adminId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(adminBackupCodes)
    .where(and(eq(adminBackupCodes.adminId, adminId), isNull(adminBackupCodes.usedAt)));
  return row?.n ?? 0;
}

/** The second step is done: the session becomes a full, 24-hour one. */
export async function finishSession(sessionToken: string): Promise<Date> {
  const expiresAt = new Date(Date.now() + FULL_SESSION_MS);
  await db
    .update(adminSessions)
    .set({ secondStepAt: new Date(), expiresAt })
    .where(eq(adminSessions.sessionToken, sessionToken));
  return expiresAt;
}

/**
 * For a lost phone with no backup codes left: clears the secret and the codes
 * and signs the admin out everywhere. They set it up again at the next sign-in.
 * Run by scripts/resetAdminTwoStep.ts on the server.
 */
export async function resetAdminTwoStep(adminId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(admins)
      .set({ twoStepSecret: null, twoStepPendingSecret: null, twoStepEnabledAt: null, twoStepLastStep: null })
      .where(eq(admins.id, adminId));
    await tx.delete(adminBackupCodes).where(eq(adminBackupCodes.adminId, adminId));
    await tx.delete(adminSessions).where(eq(adminSessions.adminId, adminId));
  });
}
