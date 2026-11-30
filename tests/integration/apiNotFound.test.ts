import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

// Audit F-M17: an unknown /api/* path used to fall through to the SPA catch-all
// and return 200 text/html (masking missing endpoints and confusing clients).
// Unknown API routes must return a JSON 404.
describe("unknown /api routes", () => {
  it("returns a JSON 404 (not HTML) for an unknown /api path (F-M17)", async () => {
    const res = await request(app).get("/api/does-not-exist-xyz");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(res.body.message).toBeDefined();
  });

  it("applies to non-GET methods too", async () => {
    const res = await request(app).post("/api/nope-not-a-route");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/json/);
  });
});
