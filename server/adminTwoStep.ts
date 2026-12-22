import { withinModeratorDeadlines } from "./inactivityPolicy";
import { browserRecognitionDays } from "@shared/adminSecurity";
import { createHash, randomBytes } from "crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { db } from "./db";
import { admins, adminBackupCodes, adminSessions, adminSignInAlerts, type Admin } from "@shared/schema";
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
  return recordStep(admin.id, admin.twoStepSecret, result.step);
}

async function recordStep(adminId: string, secret:string, step: number): Promise<boolean> {
  const updated = await db
    .update(admins)
    .set({ twoStepLastStep: step })
    .where(and(eq(admins.id, adminId), eq(admins.twoStepSecret,secret), or(isNull(admins.twoStepLastStep), lt(admins.twoStepLastStep, step))))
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
  const pending=admin.twoStepPendingSecret;
  const confirmed=await db.transaction(async (tx) => {
    const [updated]=await tx
      .update(admins)
      .set({
        twoStepSecret: admin.twoStepPendingSecret,
        twoStepPendingSecret: null,
        twoStepEnabledAt: admin.twoStepEnabledAt ?? new Date(),
        twoStepLastStep: result.step,
      })
      .where(and(eq(admins.id, admin.id),eq(admins.twoStepPendingSecret,pending),
        withBackupCodes ? isNull(admins.twoStepEnabledAt) : sql`${admins.twoStepEnabledAt} IS NOT NULL`))
      .returning({id:admins.id});
    if(!updated)return false;
    if (withBackupCodes) await replaceCodes(tx, admin.id, backupCodes, key);
    return true;
  });
  return confirmed ? { ok: true, backupCodes } : {ok:false};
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

/** Rotate the password-only cookie as part of the single-use transition. */
export async function finishSession(sessionToken: string, adminId: string, marker: unknown, backup: boolean) {
  const token = randomBytes(32).toString("hex");
  const digest = (value: string) => createHash("sha256").update(adminId + ":" + value).digest("hex");
  return db.transaction(async tx => {
    // Use the same lock order as suspension and forced sign-out.
    const now = new Date();
    const [staff] = await tx.update(admins)
      .set({ failedLoginAttempts: 0, lockedUntil: null, lastLogin: now })
      .where(and(eq(admins.id, adminId), isNull(admins.suspendedAt), withinModeratorDeadlines))
      .returning({id:admins.id});
    if (!staff) throw new Error("Sign-in unavailable");
    const [session] = await tx.update(adminSessions)
      .set({ sessionToken: token, secondStepAt: now, lastSeenAt: now, lastInteractionAt: now,
        expiresAt: new Date(now.getTime() + FULL_SESSION_MS) })
      .where(and(eq(adminSessions.adminId, adminId), eq(adminSessions.sessionToken, sessionToken),
        isNull(adminSessions.secondStepAt), sql`${adminSessions.expiresAt} > clock_timestamp() AT TIME ZONE 'UTC'`))
      .returning({ id: adminSessions.id, device: adminSessions.device });
    if (!session) throw new Error("Sign-in session expired");

    // This cookie can only suppress repeat notifications, never a sign-in step.
    if (typeof marker === "string" && /^[a-f0-9]{64}$/.test(marker)) {
      const known = await tx.execute(sql`SELECT 1 FROM admin_sign_in_alerts
        WHERE admin_id=${adminId} AND browser_hash=${digest(marker)}
        AND device IS NOT DISTINCT FROM ${session.device}::text
        AND signed_in_at > clock_timestamp() - make_interval(days => ${browserRecognitionDays}::integer)
        LIMIT 1`);
      if (known.rows.length) return { token };
    }
    const browser = randomBytes(32).toString("hex");
    await tx.insert(adminSignInAlerts).values({
      adminId, sessionId:session.id, device: session.device, backup, browserHash: digest(browser),
    });
    return { token, browser };
  });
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
    await tx.update(adminSignInAlerts).set({ browserHash: null }).where(eq(adminSignInAlerts.adminId, adminId));
  });
}
