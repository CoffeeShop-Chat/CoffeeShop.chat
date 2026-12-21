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

async function newSession(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"], ageAttested: true });
  return sessionFromCookie(res);
}

describe("CSRF protection on a state-changing route (POST /api/users/location)", () => {
  it("rejects a state-changing POST without an X-CSRF-Token header (403)", async () => {
    const token = await newSession("dave_test");
    const res = await request(app)
      .post("/api/users/location")
      .set("Cookie", `sessionToken=${token}`)
      .send({ latitude: 23.8, longitude: 90.4 });
    expect(res.status).toBe(403);
  });

  it("accepts the POST when a valid CSRF token is supplied", async () => {
    const token = await newSession("erin_test");
    const csrfRes = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${token}`);
    const csrf = csrfRes.body.csrfToken as string;
    const res = await request(app)
      .post("/api/users/location")
      .set("Cookie", `sessionToken=${token}`)
      .set("X-CSRF-Token", csrf)
      .send({ latitude: 23.8, longitude: 90.4 });
    expect(res.status).not.toBe(403);
    expect(res.status).toBeLessThan(500);
  });
});

describe("CSRF protection on comment endpoints", () => {
  it("rejects comment creation without a CSRF token", async () => {
    const sessionToken = await newSession("frank_test");
    const res = await request(app)
      .post("/api/posts/00000000-0000-0000-0000-000000000000/comments")
      .set("Cookie", `sessionToken=${sessionToken}`)
      .send({ content: "hi" });
    expect(res.status).toBe(403);
  });
});

it("shares a token between tabs but isolates other sessions for the same account", async () => {
  const { createAuthedUser, cookie } = await import("../helpers/auth");
  const { storage } = await import("../../server/storage");
  const a = await createAuthedUser();
  const b = { ...a, sessionToken: crypto.randomUUID() };
  await storage.createAnonymousSession({
    userId: a.id, sessionToken: b.sessionToken, expiresAt: new Date(Date.now() + 3600000),
  });
  const get = async (session: typeof a) => (await request(app).get("/api/csrf-token")
    .set("Cookie", cookie(session)).expect(200)).body.csrfToken;
  const [first, second, other] = await Promise.all([get(a), get(a), get(b)]);
  expect(first).toEqual(second);
  expect(other).not.toEqual(first);
  const send = (token: string) => request(app).post("/api/users/location")
    .set("Cookie", cookie(a)).set("X-CSRF-Token", token).send({ latitude: 0, longitude: 0 });
  expect((await send(other).expect(403)).body.code).toBe("CSRF_INVALID");
  await send(first).expect(200);
});
