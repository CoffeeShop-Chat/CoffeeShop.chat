import { sessionFromCookie } from "../helpers/auth";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { anonymousSessions, userCredentials, users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { hashPassword } from "../../server/passwordUtils";

let app: Express;

// Session tokens are UUIDs (server/routes.ts uses randomUUID() for anonymous sessions);
// CSRF tokens are 64-hex session authenticators. Keep them distinct.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[a-f0-9]{64}$/;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000; // SESSION_TTL_MS default (2592000 s)

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

async function createAnonUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"], ageAttested: true });
  return res;
}

describe("anonymous session", () => {
  it("creates a session: sets a UUID in an HttpOnly cookie only", async () => {
    const res = await createAnonUser("alice_test");
    expect(res.status).toBeLessThan(400);
    expect(res.body.user.locationVersion).toMatch(HEX64_RE);
    expect(res.body).not.toHaveProperty("sessionToken");
    expect(sessionFromCookie(res)).toMatch(UUID_RE);
    const setCookie = res.headers["set-cookie"]?.find((line: string) => line.startsWith("sessionToken=")) ?? "";
    expect(setCookie).toMatch(/sessionToken=/);
    expect(setCookie).toMatch(/HttpOnly/i);
  });

  it("validates the session token on an authenticated route", async () => {
    const signup = await createAnonUser("bob_test");
    const res = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${sessionFromCookie(signup)}`);
    expect(res.status).toBe(200);
    expect(res.body.csrfToken).toMatch(HEX64_RE);
  });

  it("rejects an expired session token with 401", async () => {
    const { body } = await createAnonUser("carol_test");
    // Insert an expired session row for the same user with a fresh token.
    const userId = body.user.id;
    const expiredToken = "e".repeat(64);
    await db.insert(anonymousSessions).values({
      userId,
      sessionToken: expiredToken,
      expiresAt: new Date(Date.now() - 60_000),
    });
    const res = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${expiredToken}`);
    expect(res.status).toBe(401);
  });

  it("rejects an unknown/invalid token with 401", async () => {
    const res = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${"f".repeat(64)}`);
    expect(res.status).toBe(401);
  });

  it("returns 401 with a clear message when no token is provided", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/no session token/i);
  });

  it("persists a 30-day expiry and sets a 30-day cookie Max-Age", async () => {
    const before = Date.now();
    const res = await createAnonUser("dave_test");
    const [row] = await db
      .select()
      .from(anonymousSessions)
      .where(eq(anonymousSessions.sessionToken, sessionFromCookie(res)));
    expect(row).toBeTruthy();
    // DB expiresAt ≈ now + 30 days (±1 min)
    expect(Math.abs(row.expiresAt.getTime() - before - THIRTY_DAYS_MS)).toBeLessThanOrEqual(60_000);
    // Set-Cookie Max-Age (seconds) ≈ 30 days
    const setCookie = res.headers["set-cookie"]?.find((line: string) => line.startsWith("sessionToken=")) ?? "";
    const maxAge = Number(setCookie.match(/Max-Age=(\d+)/i)?.[1]);
    expect(maxAge).toBe(THIRTY_DAYS_MS / 1000);
  });
});

describe("login enumeration resistance", () => {
  let counter = 0;

  async function makeCredential(opts: { email: string; password?: string | null; verified: boolean }) {
    counter += 1;
    // Insert directly to avoid hitting the createUserLimiter (max 5/hr, already
    // consumed by the anonymous-session tests above in this file).
    const [user] = await db.insert(users).values({ username: `lg_user_${counter}` }).returning();
    const userId = user.id as string;
    const passwordHash = opts.password ? await hashPassword(opts.password) : null;
    await db.insert(userCredentials).values({
      userId,
      email: opts.email,
      passwordHash,
      emailVerified: opts.verified,
    });
    return userId;
  }

  it("unknown email and known-unverified (wrong password) return identical 400", async () => {
    await makeCredential({ email: "known_unverified@example.com", password: "Right!Pass123", verified: false });
    const unknown = await request(app).post("/api/auth/login")
      .send({ email: "nobody@example.com", password: "whatever123" });
    const knownWrong = await request(app).post("/api/auth/login")
      .send({ email: "known_unverified@example.com", password: "WRONGpass123" });
    expect(unknown.status).toBe(400);
    expect(knownWrong.status).toBe(400);
    expect(knownWrong.body.message).toBe(unknown.body.message);
  });

  it("passwordless account returns the same generic 400 as unknown email", async () => {
    await makeCredential({ email: "magic_only@example.com", password: null, verified: true });
    const res = await request(app).post("/api/auth/login")
      .send({ email: "magic_only@example.com", password: "anything123" });
    const unknown = await request(app).post("/api/auth/login")
      .send({ email: "nobody2@example.com", password: "anything123" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(unknown.body.message);
  });

  it("correct password on unverified account returns 401 'Email not verified' (positive disclosure path)", async () => {
    const correctPassword = "CorrectPass!9";
    await makeCredential({ email: "unverified_correct@example.com", password: correctPassword, verified: false });
    const res = await request(app).post("/api/auth/login")
      .send({ email: "unverified_correct@example.com", password: correctPassword });
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/email not verified/i);
  });
});

describe("password login session TTL (30 days)", () => {
  it("persists a 30-day expiry and sets a 30-day cookie Max-Age", async () => {
    const email = "ttl_login@example.com";
    const password = "CorrectPass!9";
    const [user] = await db.insert(users).values({ username: "ttl_login_user" }).returning();
    await db.insert(userCredentials).values({
      userId: user.id as string,
      email,
      passwordHash: await hashPassword(password),
      emailVerified: true,
    });

    const before = Date.now();
    const res = await request(app).post("/api/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("sessionToken");
    expect(sessionFromCookie(res)).toMatch(HEX64_RE);

    const [row] = await db
      .select()
      .from(anonymousSessions)
      .where(eq(anonymousSessions.sessionToken, sessionFromCookie(res)));
    expect(row).toBeTruthy();
    expect(Math.abs(row.expiresAt.getTime() - before - THIRTY_DAYS_MS)).toBeLessThanOrEqual(60_000);

    const setCookie = res.headers["set-cookie"]?.find((line: string) => line.startsWith("sessionToken=")) ?? "";
    const maxAge = Number(setCookie.match(/Max-Age=(\d+)/i)?.[1]);
    expect(maxAge).toBe(THIRTY_DAYS_MS / 1000);
  });
});

describe("session rotation on email link (L-4)", () => {
  it("invalidates the pre-upgrade session token after link-email", async () => {
    const signup = await createAnonUser("rotate_test");
    const oldToken = sessionFromCookie(signup);
    // Sanity: old token works first
    const before = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${oldToken}`);
    expect(before.status).toBe(200);
    const csrfToken = before.body.csrfToken as string;
    // Link an email+password (email send returns false in test → 500, but rotation
    // already ran before the email send, so the old token is invalidated regardless).
    await request(app)
      .post("/api/users/link-email")
      .set("Cookie", `sessionToken=${oldToken}`)
      .set("X-CSRF-Token", csrfToken)
      .send({ email: "rotate_test@example.com", password: "Str0ng!Passw0rd9", authMethod: "password" });
    // The OLD token must now be rejected.
    const after = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${oldToken}`);
    expect(after.status).toBe(401);
  });
});
