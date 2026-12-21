import { sessionFromCookie } from "../helpers/auth";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

async function newUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"], ageAttested: true });
  return { id: res.body.user.id as string, token: sessionFromCookie(res) };
}

describe("POST /api/admin/populate-avatars authorization", () => {
  it("rejects populate-avatars for a non-admin authenticated user", async () => {
    const signup = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "noadmin_test", interests: ["coffee"], ageAttested: true });
    const res = await request(app)
      .post("/api/admin/populate-avatars")
      .set("Cookie", `sessionToken=${sessionFromCookie(signup)}`);
    expect([401, 403]).toContain(res.status);
  });
});

// Cross-user profile viewing is an intended feature (chat header shows the partner's
// profile). The security property is that GET /api/users/:id returns ONLY sanitized
// fields — never email, real names, or exact coordinates.
describe("GET /api/users/:id returns only sanitized fields for other users", () => {
  it("lets an authenticated user view another user's sanitized profile", async () => {
    const a = await newUser("viewer_user");
    const b = await newUser("viewed_user");
    const res = await request(app)
      .get(`/api/users/${b.id}`)
      .set("Cookie", `sessionToken=${a.token}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(b.id);
    expect(res.body.username).toBe("viewed_user");

    // Must NOT leak sensitive fields.
    expect(res.body.email).toBeUndefined();
    expect(res.body.firstName).toBeUndefined();
    expect(res.body.lastName).toBeUndefined();
    expect(res.body.profileImageUrl).toBeUndefined();
    expect(res.body.latitude).toBeUndefined();
    expect(res.body.longitude).toBeUndefined();
  });
});
