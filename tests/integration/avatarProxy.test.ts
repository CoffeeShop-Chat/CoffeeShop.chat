import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

// Regression cover for GET /api/avatars/:userId/:style/:seed?format=png — added so
// mobile (RN Image cannot render SVG) can request a PNG rendition of the same
// DiceBear-backed avatar. Default (no ?format param) must stay byte-identical SVG
// behavior for web. server/routes.ts:~4140.

let app: Express;
beforeAll(async () => {
  ({ app } = await createApp());
});

describe("avatar proxy format param", () => {
  afterEach(() => vi.restoreAllMocks());

  it("serves PNG when ?format=png is passed", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), { status: 200 }));

    const res = await request(app).get("/api/avatars/u1/bottts/seed1?format=png");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("image/png");
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/bottts/png?seed=seed1");
  });

  it("defaults to SVG (unchanged web behavior)", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("<svg/>", { status: 200 }));

    const res = await request(app).get("/api/avatars/u1/bottts/seed1");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("image/svg+xml");
  });

  it("rejects unknown formats", async () => {
    const res = await request(app).get("/api/avatars/u1/bottts/seed1?format=gif");

    expect(res.status).toBe(400);
  });

  it("still rejects an unknown style before format is considered", async () => {
    const res = await request(app).get("/api/avatars/u1/not-a-style/seed1?format=png");

    expect(res.status).toBe(400);
  });
});
