import { withinModeratorDeadlines } from "./inactivityPolicy";
import { randomBytes } from "crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  admins,
  adminSessions,
  type Admin,
  type AdminSession,
} from "@shared/schema";
import { db } from "./db";
import { PENDING_SESSION_MS } from "./adminTwoStep";

// Retain only fixed labels. The user agent is a hint, never an identity check.
export function deviceLabel(rawAgent: string) {
  // Real user agents are a few hundred characters; a longer header is noise.
  // Every pattern below is a fixed token, so matching stays linear (the old
  // /Edg[A-Za-z]*\// backtracked on "edgedgedg…": CodeQL, PR #35).
  const agent = String(rawAgent ?? "").slice(0, 512);
  const browser = /\bEdg(?:e|A|iOS)?\//i.test(agent)
    ? "Edge"
    : /Firefox|FxiOS/i.test(agent)
    ? "Firefox"
    : /Chrome|CriOS/i.test(agent)
    ? "Chrome"
    : /Safari/i.test(agent)
    ? "Safari"
    : "Unknown browser";
  const system = /iPhone|iPad|iPod/i.test(agent)
    ? "iOS"
    : /Android/i.test(agent)
    ? "Android"
    : /Windows/i.test(agent)
    ? "Windows"
    : /Macintosh/i.test(agent)
    ? "macOS"
    : /Linux/i.test(agent)
    ? "Linux"
    : null;
  return system ? browser + " on " + system : browser;
}

// A password check can overlap an emergency suspension or sign-out. Serialize
// issuance with staff changes and discard a stale password or access revision.
export async function beginAdminSession(admin: Admin, agent: string) {
  return db.transaction(async (tx) => {
    const [allowed] = await tx
      .select({ id: admins.id })
      .from(admins)
      .where(
        and(
          eq(admins.id, admin.id),
          isNull(admins.suspendedAt),
          withinModeratorDeadlines,
          eq(admins.passwordHash, admin.passwordHash),
          sql`${admins.permissionRevision} IS NOT DISTINCT FROM ${admin.permissionRevision}::uuid`
        )
      )
      .for("update");
    if (!allowed) return;
    const token = randomBytes(32).toString("hex");
    const now = new Date();
    await tx.insert(adminSessions).values({
      adminId: admin.id,
      sessionToken: token,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + PENDING_SESSION_MS),
      device: deviceLabel(agent),
    });
    return token;
  });
}

// Coalesce activity writes. The session-status poll deliberately skips this.
export async function recordAdminRequest(session: AdminSession) {
  if (session.lastSeenAt && Date.now() - session.lastSeenAt.getTime() < 30000)
    return;
  await db
    .update(adminSessions)
    .set({ lastSeenAt: sql`clock_timestamp()` })
    .where(
      and(
        eq(adminSessions.id, session.id),
        sql`(${adminSessions.lastSeenAt} IS NULL OR ${adminSessions.lastSeenAt} < clock_timestamp()-interval '30 seconds')`
      )
    );
}
