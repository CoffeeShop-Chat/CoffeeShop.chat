import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";
import { inviteRequests, adminActionLogs } from "@shared/schema";
import { eq } from "drizzle-orm";
import { createInviteRequest } from "../../server/inviteRequests";
import { isCodeValid, normalizeCode } from "../../server/inviteCodes";
import { createUserLimiter } from "../../server/security";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

let adminCookie: string;
let csrf: string;
beforeEach(async () => {
  await resetDb();
  const seeded = await seedAdminSession();
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
  // Reset the in-memory createUserLimiter (5/hr/IP) before each test so the
  // end-to-end signup test below doesn't get 429'd by a previous test's calls.
  await (createUserLimiter as any).resetKey("::1");
  await (createUserLimiter as any).resetKey("::ffff:127.0.0.1");
  await (createUserLimiter as any).resetKey("127.0.0.1");
});

async function seedPending(email = "a@b.co") {
  await createInviteRequest(email, "hi");
  const [row] = await db.select().from(inviteRequests);
  return row.id;
}

describe("authz", () => {
  it("rejects without an admin session", async () => {
    expect((await request(app).get("/api/admin/invite-requests")).status).toBe(401);
    expect((await request(app).post("/api/admin/invite-requests/x/approve")).status).toBe(401);
  });
});

describe("GET /api/admin/invite-requests", () => {
  it("defaults to pending; filters by status", async () => {
    await seedPending();
    const r = await request(app).get("/api/admin/invite-requests").set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(1);
    expect(r.body[0].email).toBe("a@b.co");
    const approved = await request(app).get("/api/admin/invite-requests?status=approved").set("Cookie", adminCookie);
    expect(approved.body).toEqual([]);
  });
});

describe("POST /api/admin/invite-requests/:id/approve", () => {
  it("approves: mints a claimable code; emailSent false when unconfigured", async () => {
    const id = await seedPending();
    const r = await request(app)
      .post(`/api/admin/invite-requests/${id}/approve`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("approved");
    expect(r.body.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(r.body.emailSent).toBe(false); // no RESEND_API_KEY in tests -> manual delivery path
    expect(await isCodeValid(normalizeCode(r.body.code))).toBe(true);
    // Audit trail: logged like every other mutating admin route — and with NO
    // requester email in details (GDPR: delete must fully erase the address).
    const audits = await db.select().from(adminActionLogs).where(eq(adminActionLogs.action, "approve_invite_request"));
    expect(audits.length).toBe(1);
    expect(audits[0].targetType).toBe("invite_request");
    expect(audits[0].targetId).toBe(id);
    expect(audits[0].details).toEqual({ emailSent: false });
    expect(JSON.stringify(audits[0].details)).not.toContain("a@b.co");
  });
  it("approve twice -> 409; unknown/malformed id -> 404", async () => {
    const id = await seedPending();
    await request(app).post(`/api/admin/invite-requests/${id}/approve`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    const again = await request(app).post(`/api/admin/invite-requests/${id}/approve`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(again.status).toBe(409);
    const missing = await request(app)
      .post(`/api/admin/invite-requests/00000000-0000-0000-0000-000000000000/approve`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(missing.status).toBe(404);
    const malformed = await request(app)
      .post(`/api/admin/invite-requests/not-a-uuid/approve`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(malformed.status).toBe(404);
  });
});

describe("deny + delete", () => {
  it("deny sets status; deny again 409", async () => {
    const id = await seedPending();
    const r = await request(app).post(`/api/admin/invite-requests/${id}/deny`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    const again = await request(app).post(`/api/admin/invite-requests/${id}/deny`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(again.status).toBe(409);
    const audits = await db.select().from(adminActionLogs).where(eq(adminActionLogs.action, "deny_invite_request"));
    expect(audits.length).toBe(1); // only the successful deny is audited, not the 409
    expect(audits[0].targetId).toBe(id);
  });
  it("delete erases and frees the email; unknown id 404", async () => {
    const id = await seedPending();
    const r = await request(app).delete(`/api/admin/invite-requests/${id}`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    expect(await createInviteRequest("a@b.co")).toBe("created");
    const again = await request(app).delete(`/api/admin/invite-requests/${id}`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(again.status).toBe(404);
    const audits = await db.select().from(adminActionLogs).where(eq(adminActionLogs.action, "delete_invite_request"));
    expect(audits.length).toBe(1);
    expect(audits[0].targetId).toBe(id);
    expect(JSON.stringify(audits[0].details)).not.toContain("a@b.co"); // GDPR: no email survives the erasure
  });
});

describe("end-to-end with the gate", () => {
  it("an approved request's code claims at signup when the gate is on", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    try {
      const id = await seedPending();
      const approve = await request(app)
        .post(`/api/admin/invite-requests/${id}/approve`)
        .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
      const signup = await request(app).post("/api/users/anonymous")
        .send({ username: "invited_user", interests: [], ageAttested: true, inviteCode: approve.body.code });
      expect(signup.status).toBe(200);
    } finally {
      delete process.env.INVITE_GATE_ENABLED;
    }
  });
});
