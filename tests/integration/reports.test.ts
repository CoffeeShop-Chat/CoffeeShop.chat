import { sessionFromCookie } from "../helpers/auth";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, userReports } from "@shared/schema";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";
import { seedAdminSession } from "../helpers/admin";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

describe("user report reasons[] validation (L-7)", () => {
  async function authedAnon() {
    const signup = await request(app).post("/api/users/anonymous")
      .send({ username: "rep_l7_test", interests: ["coffee"], ageAttested: true });
    const cookie = `sessionToken=${sessionFromCookie(signup)}`;
    const csrf = await request(app).get("/api/csrf-token").set("Cookie", cookie);
    return { cookie, csrfToken: csrf.body.csrfToken as string };
  }

  it("rejects a report whose reasons contain a non-string element", async () => {
    const { cookie, csrfToken } = await authedAnon();
    const res = await request(app).post("/api/users/report")
      .set("Cookie", cookie).set("X-CSRF-Token", csrfToken)
      .send({ reportedUserId: "00000000-0000-0000-0000-000000000000", reasons: [{ evil: true }], customReason: "x" });
    expect(res.status).toBe(400);
  });

  it("rejects a report whose reason string exceeds 100 chars", async () => {
    const { cookie, csrfToken } = await authedAnon();
    const res = await request(app).post("/api/users/report")
      .set("Cookie", cookie).set("X-CSRF-Token", csrfToken)
      .send({ reportedUserId: "00000000-0000-0000-0000-000000000000", reasons: ["a".repeat(101)] });
    expect(res.status).toBe(400);
  });

  // audit B12: you cannot report yourself
  it("rejects a self-report", async () => {
    const signup = await request(app).post("/api/users/anonymous")
      .send({ username: "b12_self", interests: ["coffee"], ageAttested: true });
    const cookie = `sessionToken=${sessionFromCookie(signup)}`;
    const csrf = await request(app).get("/api/csrf-token").set("Cookie", cookie);
    const res = await request(app).post("/api/users/report")
      .set("Cookie", cookie).set("X-CSRF-Token", csrf.body.csrfToken)
      .send({ reportedUserId: signup.body.user.id, reasons: ["spam"] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/yourself/i);
  });
});

describe("banned users (audit B1)", () => {
  async function authedAnon(username: string) {
    const signup = await request(app).post("/api/users/anonymous")
      .send({ username, interests: ["coffee"], ageAttested: true });
    const cookie = `sessionToken=${sessionFromCookie(signup)}`;
    const csrf = await request(app).get("/api/csrf-token").set("Cookie", cookie);
    return { userId: signup.body.user.id as string, cookie, csrfToken: csrf.body.csrfToken as string };
  }

  it("blocks profile edits for a banned user but still allows data export", async () => {
    const { userId, cookie, csrfToken } = await authedAnon("b1_banned");
    const banner = await authedAnon("b1_banner");
    await storage.banUser({ userId, reason: "test", bannedBy: banner.userId, expiresAt: null } as any);

    const edit = await request(app).patch("/api/users/me")
      .set("Cookie", cookie).set("X-CSRF-Token", csrfToken)
      .send({ bio: "still here" });
    expect(edit.status).toBe(403);
    expect(edit.body.banned).toBe(true);

    // GDPR data-subject rights must remain available while banned.
    const exp = await request(app).get("/api/users/me/export").set("Cookie", cookie);
    expect(exp.status).toBe(200);
  });
});

// ---- helpers ----

async function seedUser(username: string, registered = true) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({
    userId: user.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
  });
  return { user, sessionToken };
}

// ---- tests ----

describe("PATCH /api/admin/reports/:id/action — older report lookup (H-02)", () => {
  it("actioning the OLDER of two reports returns 200, not 404", async () => {
    const reporter1 = await seedUser("h02_reporter1");
    const reporter2 = await seedUser("h02_reporter2");
    const reported = await seedUser("h02_reported");
    const { admin, adminCookie } = await seedAdminSession();

    // Insert two reports directly so we control creation order
    const [olderReport] = await db
      .insert(userReports)
      .values({
        reporterId: reporter1.user.id,
        reportedUserId: reported.user.id,
        reasons: ["spam"],
      })
      .returning();

    // A small delay ensures the second report gets a later timestamp
    await new Promise((r) => setTimeout(r, 5));

    await db.insert(userReports).values({
      reporterId: reporter2.user.id,
      reportedUserId: reported.user.id,
      reasons: ["harassment"],
    });

    // Generate a CSRF token for the admin user (uses admin's userId as the identity key)
    const csrfToken = await storage.generateCsrfToken(admin.userId);

    // Action the OLDER report — this used to 404 because only 1 report was fetched (the newest)
    const res = await request(app)
      .patch(`/api/admin/reports/${olderReport.id}/action`)
      .set("Cookie", adminCookie)
      .set("X-CSRF-Token", csrfToken)
      .send({ action: "dismiss" });

    expect(res.status).toBe(200);

    // Verify the status was actually updated in the DB
    const [updated] = await db
      .select()
      .from(userReports)
      .where(
        (await import("drizzle-orm")).eq(userReports.id, olderReport.id)
      );
    expect(updated.status).toBe("dismissed");
  });
});
