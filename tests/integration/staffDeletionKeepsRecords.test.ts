/**
 * Deleting a staff member's account (GDPR erasure or an admin deleting them)
 * must not undo their moderation. deleteUserCompletely used to delete every
 * ban the person had issued — silently unbanning those members — and their
 * admin action log, and staff_alerts about them cascaded away. Now the records
 * stay and only the link to the deleted person is cleared (review of the
 * December moderation work, 2026-12-22).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { bannedUsers, adminActionLogs, staffAlerts } from "@shared/schema";

beforeEach(async () => { await resetDb(); });

describe("deleting a staff account", () => {
  it("keeps the bans they issued in force", async () => {
    const moderator = await createAuthedUser();
    const member = await createAuthedUser();
    await storage.banUser({ userId: member.id, bannedBy: moderator.id, reason: "spam" } as any);

    await storage.deleteUserCompletely(moderator.id);

    expect(await storage.getActiveBan(member.id)).toBeTruthy();
    const [row] = await db.select().from(bannedUsers).where(eq(bannedUsers.userId, member.id));
    expect(row.bannedBy).toBeNull();
  });

  it("keeps their admin action log, without the link to them", async () => {
    const moderator = await createAuthedUser();
    const member = await createAuthedUser();
    await storage.logAdminAction({ adminId: moderator.id, action: "ban_user", targetType: "user", targetId: member.id, details: {} } as any);

    await storage.deleteUserCompletely(moderator.id);

    const rows = await db.select().from(adminActionLogs).where(eq(adminActionLogs.targetId, member.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].adminId).toBeNull();
  });

  it("keeps staff alerts about them", async () => {
    const moderator = await createAuthedUser();
    await db.insert(staffAlerts).values({
      moderatorId: moderator.id, rule: "evidence", scope: "7d", hits: 9, threshold: "5", events: [], lastAt: new Date(),
    } as any);

    await storage.deleteUserCompletely(moderator.id);

    const rows = await db.select().from(staffAlerts);
    expect(rows).toHaveLength(1);
    expect(rows[0].moderatorId).toBeNull();
  });

  it("still erases a member's own ban record when the member is deleted", async () => {
    const moderator = await createAuthedUser();
    const member = await createAuthedUser();
    await storage.banUser({ userId: member.id, bannedBy: moderator.id, reason: "spam" } as any);
    await storage.deleteUserCompletely(member.id);
    expect(await db.select().from(bannedUsers).where(eq(bannedUsers.userId, member.id))).toHaveLength(0);
  });
});
