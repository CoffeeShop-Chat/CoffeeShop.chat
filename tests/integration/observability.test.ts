import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});

describe("request correlation", () => {
  it("returns an X-Request-Id header on responses", async () => {
    const res = await request(app).get("/api/csrf-token");
    expect(res.headers["x-request-id"]).toMatch(/^[a-f0-9]{8,}$/);
  });

  it("echoes a caller-supplied X-Request-Id", async () => {
    const res = await request(app)
      .get("/api/csrf-token")
      .set("X-Request-Id", "abcdef12");
    expect(res.headers["x-request-id"]).toBe("abcdef12");
  });

  it("ignores an unsafe caller-supplied X-Request-Id (injection guard)", async () => {
    // Oversized + non-token chars must NOT be reflected; a clean id is generated instead.
    const evil = "x".repeat(200) + "\t<script>";
    const res = await request(app).get("/api/csrf-token").set("X-Request-Id", evil);
    expect(res.headers["x-request-id"]).not.toBe(evil);
    expect(res.headers["x-request-id"]).toMatch(/^[a-f0-9]{8,}$/);
  });
});

describe("GET /api/health", () => {
  it("reports ok with a live database", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.db).toBe("up");
    expect(typeof res.body.timestamp).toBe("string");
  });
});
