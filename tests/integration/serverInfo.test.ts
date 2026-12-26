import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { serverSettings } from "@shared/schema";
import { setJoinPolicy } from "../../server/joinPolicy";
import { setServerIdentity } from "../../server/serverInfo";
import {
  setAttestationVerifier,
  StubAttestationVerifier,
  CompositeAttestationVerifier,
} from "../../server/attestation";

// Push configuration is replaced at the module boundary: a test must never reach Firebase.
const push = vi.hoisted(() => ({ projectId: null as string | null }));
vi.mock("../../server/notificationService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../server/notificationService")>();
  return { ...actual, getPushProjectId: () => push.projectId };
});

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  push.projectId = null;
});
afterEach(() => { setAttestationVerifier(new StubAttestationVerifier()); });
afterAll(async () => { await resetDb(); });

const VENUE = { venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 };
const get = () => request(app).get("/api/server-info").set("Host", "chat.example.org");

describe("GET /api/server-info", () => {
  it("answers anyone, without a session, with the full shape", async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      software: "coffeeshop",
      apiVersion: 1,
      name: "chat.example.org",
      operator: { name: null, contact: null },
      join: { rule: "open", venueName: null, radiusMeters: null },
      features: { pushProjectId: null, beanEarning: false, voiceNotes: false },
      links: {
        terms: "/TOS.md", privacy: "/PRIVACY.md", childSafety: "/CHILD-SAFETY.md",
        source: "https://github.com/CoffeeShop-Chat/CoffeeShop.chat",
      },
    });
  });

  it("is cacheable for five minutes", async () => {
    expect((await get()).headers["cache-control"]).toBe("public, max-age=300");
  });

  it("falls back to the request's host name when no name is stored", async () => {
    const r = await request(app).get("/api/server-info").set("Host", "another.example.org:8443");
    expect(r.body.name).toBe("another.example.org");
  });

  it("shows the stored name and operator", async () => {
    await setServerIdentity(
      { name: "Riverside Café", operatorName: "Riverside Café Ltd", operatorContact: "hello@example.org" },
      null,
    );
    const r = await get();
    expect(r.body.name).toBe("Riverside Café");
    expect(r.body.operator).toEqual({ name: "Riverside Café Ltd", contact: "hello@example.org" });
  });

  it("a stored row that cannot be read falls back to the host name instead of failing", async () => {
    await db.insert(serverSettings).values({ key: "identity", value: { name: 42 } });
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.name).toBe("chat.example.org");
    expect(r.body.operator).toEqual({ name: null, contact: null });
  });

  it("carries the joining rule exactly as /api/join/policy does, without venue coordinates", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await get();
    expect(r.body.join).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
    expect(r.body.join).toEqual((await request(app).get("/api/join/policy")).body);
    expect(JSON.stringify(r.body)).not.toContain("23.8103");
    expect(JSON.stringify(r.body)).not.toContain("90.4125");
  });

  it("beanEarning is true only when an attestation verifier is configured", async () => {
    expect((await get()).body.features.beanEarning).toBe(false);
    setAttestationVerifier(new CompositeAttestationVerifier({ android: { verify: async () => true } }));
    expect((await get()).body.features.beanEarning).toBe(true);
  });

  it("pushProjectId is the configured Firebase project, or null", async () => {
    expect((await get()).body.features.pushProjectId).toBeNull();
    push.projectId = "demo-push-project";
    expect((await get()).body.features.pushProjectId).toBe("demo-push-project");
  });
});
