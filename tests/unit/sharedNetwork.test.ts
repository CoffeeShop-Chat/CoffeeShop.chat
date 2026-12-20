import { describe, expect, it } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { duelProofLimiter, loginBurstLimiter, verificationBurstLimiter, resetBurstLimiter, createUserLimiter, signupClientLimiter, userLoginLimit, userMagicLinkLimit, userResetLimit } from "../../server/security";

describe("carrier-shared addresses", () => {
  it("gives different signup clients their own five attempts, including failed attempts", async () => {
    const app = express();
    app.use(cookieParser());
    const path = "/api/users/anonymous";
    app.post(path, createUserLimiter, signupClientLimiter, (_req, res) => res.sendStatus(409));
    const first = await request(app).post(path).expect(409);
    const cookie = first.headers["set-cookie"][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Max-Age=3600/);
    expect(cookie).toContain("Path=/api/users/anonymous");
    for (let i = 0; i < 4; i++) await request(app).post(path).set("Cookie", cookie.split(";")[0]).expect(409);
    await request(app).post(path).set("Cookie", cookie.split(";")[0]).expect(429);
    await request(app).post(path).expect(409);
  });

  it.each([
    ["login", userLoginLimit, 10],
    ["reset", userResetLimit, 3],
    ["magic link", userMagicLinkLimit, 5],
  ] as const)("separates %s destinations and keeps a network ceiling", async (_, limit, max) => {
    const app = express();
    app.use(express.json());
    app.post("/", limit, (_req, res) => res.sendStatus(200));
    const send = (email: string) => request(app).post("/").send({ email });
    for (let i = 0; i < max; i++) await send("Alex@example.com").expect(200);
    await send(" alex@EXAMPLE.com ").expect(429);
    for (let i = max + 1; i < max * 10; i++) await send(`other${i}@example.com`).expect(200);
    await send("last@example.com").expect(429);
  });
});

describe("short request windows", () => {
  it("keeps login, verification and reset budgets independent", async () => {
    const app = express();
    for (const [route, limit] of [["/login", loginBurstLimiter], ["/verify", verificationBurstLimiter],
      ["/reset", resetBurstLimiter]] as const) {
      app.get(route, limit, (_req, res) => res.sendStatus(204));
      for (let i = 0; i < 40; i++) await request(app).get(route).expect(204);
      await request(app).get(route).expect(429);
    }
  });

  it("shares a duel proof budget across actions but separates accounts", async () => {
    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req, { user: { id: req.header("x-fixture-user") } });
      next();
    });
    app.use(duelProofLimiter, (_req, res) => res.sendStatus(204));
    for (let i = 0; i < 60; i++) {
      await request(app).get(i % 2 ? "/next" : "/answer").set("x-fixture-user", "a").expect(204);
    }
    await request(app).get("/next").set("x-fixture-user", "a").expect(429);
    await request(app).get("/next").set("x-fixture-user", "b").expect(204);
  });
});
