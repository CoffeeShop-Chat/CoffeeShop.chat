import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";

// The production HTTPS-redirect middleware previously reflected the client-supplied
// Host header straight into the Location response, which is an open-redirect vector
// (Semgrep: tainted-redirect-express). These tests pin the hardened behaviour:
// only an allow-listed Host is preserved; anything else falls back to the canonical host.
describe("HTTPS redirect (production)", () => {
  let app: Express;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const { createApp } = await import("../../server/app");
    ({ app } = await createApp());
  });

  afterAll(() => {
    process.env.NODE_ENV = prevNodeEnv;
  });

  it("redirects http→https preserving an allow-listed Host", async () => {
    const res = await request(app)
      .get("/some/path")
      .set("X-Forwarded-Proto", "http")
      .set("Host", "coffeeshop.chat");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("https://coffeeshop.chat/some/path");
  });

  it("does NOT reflect a spoofed Host header (open-redirect guard)", async () => {
    const res = await request(app)
      .get("/login")
      .set("X-Forwarded-Proto", "http")
      .set("Host", "evil.com");
    expect(res.status).toBe(301);
    expect(res.headers.location).not.toContain("evil.com");
    // Falls back to the canonical host instead of echoing the attacker's domain.
    expect(res.headers.location).toBe("https://coffeeshop.chat/login");
  });

  it("passes the request through when already on https", async () => {
    const res = await request(app)
      .get("/no-such-route")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "coffeeshop.chat");
    expect(res.status).not.toBe(301);
  });
});
