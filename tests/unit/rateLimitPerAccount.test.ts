import { describe, it, expect } from "vitest";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import { perAccountLimiter, SHARED_NETWORK_FACTOR, CARRIER_FIRST_REQUESTS, reportLimiter } from "../../server/security";

// Signed-in limits used to be counted per IP address, so everyone on a café's
// Wi-Fi shared one budget: one duel a minute for the whole café (5-user test,
// 2026-12-16). They are now counted per account, with a per-IP backstop of
// SHARED_NETWORK_FACTOR times the limit. Requests with no account still count
// per IP, as before.
function appWith(max: number, pool = false) {
  const app = express();
  app.use((req, _res, next) => {
    const id = req.header("x-test-user");
    if (id) (req as any).user = {
      id,
      createdAt: id.startsWith("old") ? new Date(0) : id.startsWith("new") ? new Date() : undefined,
    };
    next();
  });
  app.get("/x", perAccountLimiter({ windowMs: 60_000, max, message: "slow down", firstRequestPool: pool }), (_req, res) => res.json({ ok: true }));
  app.post("/report", reportLimiter, (_req, res) => res.sendStatus(200));
  return app;
}
const hit = (app: express.Express, user?: string) => {
  const r = request(app).get("/x");
  return user ? r.set("x-test-user", user) : r;
};

describe("per-account rate limits", () => {
  it("reserves a single first request for established accounts when the normal budget is full", async () => {
    const app = appWith(2, true);
    for (let i = 0; i < 2 * SHARED_NETWORK_FACTOR; i++) await hit(app, "new" + i).expect(200);
    await hit(app, "new-late").expect(429);
    await hit(app, "missing-age").expect(429);
    await hit(app).expect(429);
    await hit(app, "old").expect(200);
    await hit(app, "old").expect(429);
    await hit(app, "old2").expect(200);
  });

  it("keeps both the per-account cap and a finite report ceiling after fallback", async () => {
    const app = appWith(2, true);
    await hit(app, "old").expect(200);
    await hit(app, "old").expect(200);
    await hit(app, "old").expect(429);
    const capacity = CARRIER_FIRST_REQUESTS + 10 * SHARED_NETWORK_FACTOR;
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const report = (i: number) => request(server).post("/report").set("x-test-user", "old" + i);
      for (let i = 0; i < capacity; i += 20) {
        await Promise.all(Array.from({length: Math.min(20,capacity-i)}, (_,j) => report(i+j).expect(200)));
      }
      await report(capacity).expect(429);
    } finally {
      server.close();
    }
  });

  it("people on the same network each get their own budget", async () => {
    const app = appWith(2);
    for (const user of ["a", "b", "c"]) {
      expect((await hit(app, user)).status).toBe(200);
      expect((await hit(app, user)).status).toBe(200);
    }
    expect((await hit(app, "a")).status).toBe(429);
    expect((await hit(app, "d")).status).toBe(200);
  });

  it("requests without an account still share one budget per IP", async () => {
    const app = appWith(2);
    expect((await hit(app)).status).toBe(200);
    expect((await hit(app)).status).toBe(200);
    expect((await hit(app)).status).toBe(429);
  });

  it("one throttled account cannot drain the shared reserve", async () => {
    const app = appWith(1);
    for (let i = 0; i <= SHARED_NETWORK_FACTOR; i++) await hit(app, "a");
    expect((await hit(app, "b")).status).toBe(200);
  });

  it("one network can't exceed the backstop, however many accounts it uses", async () => {
    const max = 2;
    const app = appWith(max);
    let ok = 0;
    for (let i = 0; i < max * SHARED_NETWORK_FACTOR + 5; i++) {
      if ((await hit(app, `user${i}`)).status === 200) ok++;
    }
    expect(ok).toBe(max * SHARED_NETWORK_FACTOR);
  });
});
