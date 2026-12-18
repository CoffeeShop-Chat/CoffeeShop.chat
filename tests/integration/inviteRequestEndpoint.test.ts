import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { inviteRequests, users, userCredentials } from "@shared/schema";
import { inviteRequestLimiter, inviteRequestLimitPerHour } from "../../server/security";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  // Requests are only stored while the gate is on (gate off = open signup,
  // nothing to request); these tests exercise the gate-on behavior.
  process.env.INVITE_GATE_ENABLED = "true";
  // In-memory limiter state survives resetDb; clear the loopback keys (same pattern as inviteGate.test.ts).
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (inviteRequestLimiter as any).resetKey(ip);
  }
});
afterEach(() => { delete process.env.INVITE_GATE_ENABLED; });

const GENERIC = "Thanks — if your request is approved you'll receive an invitation by email.";
const submit = (body: any) => request(app).post("/api/invite/request").send(body);

// Register a user with the given (already-normalized) email so getUserCredentialByEmail hits.
async function registerEmail(email: string) {
  const [user] = await db.insert(users).values({ username: `reg_${email.replace(/[^a-z0-9]/gi, "_")}` }).returning();
  await db.insert(userCredentials).values({ userId: user.id as string, email, emailVerified: true });
}

describe("POST /api/invite/request", () => {
  it("valid request -> generic 200 + pending row", async () => {
    const r = await submit({ email: "Person@Example.com", message: "hi", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    const rows = await db.select().from(inviteRequests);
    expect(rows.length).toBe(1);
    expect(rows[0].email).toBe("person@example.com");
  });
  it("duplicate email -> IDENTICAL generic 200, no second row (anti-enumeration)", async () => {
    await submit({ email: "a@b.co", ageAttested: true });
    const r = await submit({ email: "a@b.co", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    expect((await db.select().from(inviteRequests)).length).toBe(1);
  });
  it("bad email / missing attestation / long message -> 400, nothing written", async () => {
    expect((await submit({ email: "nope", ageAttested: true })).status).toBe(400);
    expect((await submit({ email: "a@b.co" })).status).toBe(400);
    expect((await submit({ email: "a@b.co", ageAttested: false })).status).toBe(400);
    expect((await submit({ email: "a@b.co", message: "x".repeat(501), ageAttested: true })).status).toBe(400);
    expect((await db.select().from(inviteRequests)).length).toBe(0);
  });
  it("gate OFF -> identical generic 200 but nothing is stored (no dormant PII collection)", async () => {
    delete process.env.INVITE_GATE_ENABLED;
    const r = await submit({ email: "gateoff@b.co", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    expect((await db.select().from(inviteRequests)).length).toBe(0);
  });
  it("already-registered email -> IDENTICAL generic 200, no row written (anti-enumeration)", async () => {
    await registerEmail("registered@example.com");
    // Mixed-case input must still match the normalized (trim+lowercase) credential.
    const r = await submit({ email: "Registered@Example.com", message: "let me in", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    // Registered emails never create an invite request row.
    expect((await db.select().from(inviteRequests)).length).toBe(0);
  });
  it("already-registered MIXED-case email -> generic 200, no row (case-insensitive skip)", async () => {
    // Credential emails are stored case-preserved, so register a mixed-case one...
    await registerEmail("Mixed@Case.com");
    // ...and request with different casing: the lowercased lookup must still match.
    const r = await submit({ email: "mixed@case.com", message: "let me in", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    // A registered address (any casing) never creates an invite request row.
    expect((await db.select().from(inviteRequests)).length).toBe(0);
  });
  it("registered and unregistered emails return byte-identical bodies + status (no enumeration signal)", async () => {
    await registerEmail("known@example.com");
    const registered = await submit({ email: "known@example.com", ageAttested: true });
    const unregistered = await submit({ email: "unknown@example.com", ageAttested: true });
    // Same status + deep-equal body regardless of registration state.
    expect(registered.status).toBe(unregistered.status);
    expect(registered.status).toBe(200);
    expect(registered.body).toEqual(unregistered.body);
    expect(registered.body).toEqual({ message: GENERIC });
    // Only the unregistered email produced a stored request.
    const rows = await db.select().from(inviteRequests);
    expect(rows.length).toBe(1);
    expect(rows[0].email).toBe("unknown@example.com");
  });
  it("request past the hourly limit -> 429", async () => {
    const limit = inviteRequestLimitPerHour();
    for (let i = 1; i <= limit; i++) {
      expect((await submit({ email: `u${i}@b.co`, ageAttested: true })).status).toBe(200);
    }
    expect((await submit({ email: `u${limit + 1}@b.co`, ageAttested: true })).status).toBe(429);
  });
});
