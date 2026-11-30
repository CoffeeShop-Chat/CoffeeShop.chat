import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { inviteRequests } from "@shared/schema";
import { isCodeValid } from "../../server/inviteCodes";
import {
  createInviteRequest, listInviteRequests, approveInviteRequest,
  denyInviteRequest, deleteInviteRequest, markInviteEmailSent,
} from "../../server/inviteRequests";

beforeEach(async () => { await resetDb(); });

describe("createInviteRequest", () => {
  it("writes a pending row with normalized email", async () => {
    expect(await createInviteRequest("  Person@Example.COM ", "hello")).toBe("created");
    const [row] = await db.select().from(inviteRequests);
    expect(row.email).toBe("person@example.com");
    expect(row.status).toBe("pending");
    expect(row.message).toBe("hello");
  });
  it("duplicate email is a no-op regardless of status", async () => {
    await createInviteRequest("a@b.co");
    expect(await createInviteRequest("a@b.co", "again")).toBe("duplicate");
    expect((await db.select().from(inviteRequests)).length).toBe(1);
  });
  it("sanitizes the message (bidi controls stripped)", async () => {
    await createInviteRequest("a@b.co", "hi‮there");
    const [row] = await db.select().from(inviteRequests);
    expect(row.message).toBe("hithere");
  });
});

describe("approveInviteRequest", () => {
  it("mints a claimable code, links it, sets status", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    const result = await approveInviteRequest(id);
    if (result.outcome !== "approved") throw new Error("expected approved");
    expect(result.email).toBe("a@b.co");
    expect(await isCodeValid(result.code)).toBe(true);
    const [row] = await db.select().from(inviteRequests);
    expect(row.status).toBe("approved");
    expect(row.inviteCodeId).toBeTruthy();
    expect(row.reviewedAt).toBeTruthy();
    expect(row.emailSent).toBe(false);
  });
  it("second approve -> conflict; unknown id -> not_found", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    await approveInviteRequest(id);
    expect((await approveInviteRequest(id)).outcome).toBe("conflict");
    expect((await approveInviteRequest("00000000-0000-0000-0000-000000000000")).outcome).toBe("not_found");
  });
});

describe("deny / delete / markEmailSent / list", () => {
  it("deny sets status + reviewedAt; deny again -> conflict", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    expect(await denyInviteRequest(id)).toBe("denied");
    expect(await denyInviteRequest(id)).toBe("conflict");
    expect(await denyInviteRequest("00000000-0000-0000-0000-000000000000")).toBe("not_found");
  });
  it("delete frees the email for re-application", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    expect(await deleteInviteRequest(id)).toBe(true);
    expect(await deleteInviteRequest(id)).toBe(false);
    expect(await createInviteRequest("a@b.co")).toBe("created");
  });
  it("markInviteEmailSent flips the flag; list joins the display code", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    const result = await approveInviteRequest(id);
    if (result.outcome !== "approved") throw new Error("expected approved");
    await markInviteEmailSent(id);
    const approved = await listInviteRequests("approved");
    expect(approved.length).toBe(1);
    expect(approved[0].emailSent).toBe(true);
    expect(approved[0].code).toBe(`${result.code.slice(0, 4)}-${result.code.slice(4)}`);
    expect(await listInviteRequests("pending")).toEqual([]);
  });
});

describe("queue view hardening", () => {
  it("caps the queue view at 200 rows", async () => {
    const bulk = Array.from({ length: 205 }, (_, i) => ({ email: `bulk${i}@example.com` }));
    await db.insert(inviteRequests).values(bulk);
    const list = await listInviteRequests("pending");
    expect(list.length).toBe(200);
  });

  it("exposes codeStatus on approved rows (unused / used / revoked)", async () => {
    const { users } = await import("@shared/schema");
    const { claimInviteCode, revokeCode } = await import("../../server/inviteCodes");
    for (const e of ["a@s.co", "b@s.co", "c@s.co"]) await createInviteRequest(e);
    const rows = await db.select().from(inviteRequests);
    const codes: Record<string, string> = {};
    for (const r of rows) {
      const result = await approveInviteRequest(r.id);
      if (result.outcome !== "approved") throw new Error("expected approved");
      codes[r.email] = result.code;
    }
    const [claimer] = await db.insert(users).values({ username: "code_claimer" }).returning();
    expect(await claimInviteCode(codes["b@s.co"], claimer.id)).toBe(true);
    expect(await revokeCode(codes["c@s.co"])).toBe(true);
    const approved = await listInviteRequests("approved");
    const byEmail = Object.fromEntries(approved.map((r) => [r.email, r.codeStatus]));
    expect(byEmail["a@s.co"]).toBe("unused");
    expect(byEmail["b@s.co"]).toBe("used");
    expect(byEmail["c@s.co"]).toBe("revoked");
  });
});
