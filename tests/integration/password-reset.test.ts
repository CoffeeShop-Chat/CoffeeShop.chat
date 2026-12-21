import { sessionFromCookie } from "../helpers/auth";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { userCredentials } from "@shared/schema";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

describe("password reset invalidates existing sessions", () => {
  it("a session token issued before reset is rejected (401) after reset", async () => {
    // 1. Create an anonymous user (also issues a session token).
    const created = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "reset_user", interests: ["coffee"], ageAttested: true });
    const userId = created.body.user.id as string;
    const oldToken = sessionFromCookie(created);

    // Sanity: the old token works before reset.
    const before = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${oldToken}`);
    expect(before.status).toBe(200);

    // 2. Give the user a credential row with a valid reset token.
    const resetToken = "resettoken_" + "a".repeat(40);
    await db.insert(userCredentials).values({
      userId,
      email: "reset_user@example.com",
      passwordResetToken: resetToken,
      passwordResetTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });

    // 3. Complete the password reset.
    const reset = await request(app)
      .post(`/api/auth/password-reset/${resetToken}`)
      .send({ newPassword: "Str0ng!Passw0rd9" });
    expect(reset.status).toBe(200);

    // 4. The OLD session token must now be rejected.
    const after = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${oldToken}`);
    expect(after.status).toBe(401);
  });
});
