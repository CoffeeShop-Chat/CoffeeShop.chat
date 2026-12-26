import { sessionFromCookie } from "../helpers/auth";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, userCredentials } from "@shared/schema";

// Signing out of an account with no email used to leave its profile on the
// server, visible to others, with nobody able to sign in to it (found on
// production 2026-12-26). The clients now delete such an account when the
// person confirms the sign-out. `onlyIfAnonymous=1` is the server's guard: a
// client that is wrong about the account never deletes one with an email.

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  const { createUserLimiter } = await import("../../server/security");
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (createUserLimiter as any).resetKey(ip);
  }
});

async function newUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["Music"], ageAttested: true });
  return { id: res.body.user.id as string, token: sessionFromCookie(res) };
}

async function csrfFor(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

const exists = async (id: string) => (await db.select({ id: users.id }).from(users).where(eq(users.id, id))).length === 1;

describe("DELETE /api/users/me?onlyIfAnonymous=1", () => {
  it("deletes an account that has no email", async () => {
    const u = await newUser("leaving_anon");
    const res = await request(app)
      .delete("/api/users/me?onlyIfAnonymous=1")
      .set("Cookie", `sessionToken=${u.token}`)
      .set("X-CSRF-Token", await csrfFor(u.token));

    expect(res.status).toBe(200);
    expect(await exists(u.id)).toBe(false);
  });

  it("refuses, and deletes nothing, when an email is linked (verified or not)", async () => {
    for (const [name, emailVerified] of [["leaving_linked", false], ["leaving_verified", true]] as const) {
      const u = await newUser(name);
      await db.insert(userCredentials).values({ userId: u.id, email: `${name}@example.com`, emailVerified });

      const res = await request(app)
        .delete("/api/users/me?onlyIfAnonymous=1")
        .set("Cookie", `sessionToken=${u.token}`)
        .set("X-CSRF-Token", await csrfFor(u.token));

      expect(res.status).toBe(409);
      expect(res.body.code).toBe("HAS_EMAIL");
      expect(await exists(u.id)).toBe(true);
      // Still signed in: the refusal changed nothing.
      const still = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${u.token}`);
      expect(still.status).toBe(200);
    }
  });

  it("without the guard, deletion is unchanged: an account with an email is still deleted on request", async () => {
    const u = await newUser("delete_linked");
    await db.insert(userCredentials).values({ userId: u.id, email: "delete_linked@example.com" });

    const res = await request(app)
      .delete("/api/users/me")
      .set("Cookie", `sessionToken=${u.token}`)
      .set("X-CSRF-Token", await csrfFor(u.token));

    expect(res.status).toBe(200);
    expect(await exists(u.id)).toBe(false);
  });

  it("still needs the CSRF token", async () => {
    const u = await newUser("leaving_no_csrf");
    const res = await request(app).delete("/api/users/me?onlyIfAnonymous=1").set("Cookie", `sessionToken=${u.token}`);
    expect(res.status).toBe(403);
    expect(await exists(u.id)).toBe(true);
  });
});
