import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});

describe("app harness", () => {
  it("returns 401 for an authenticated route with no session token", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/no session token/i);
  });

  it("applies security headers (helmet CSP present)", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.headers["content-security-policy"]).toBeTruthy();
  });
});
