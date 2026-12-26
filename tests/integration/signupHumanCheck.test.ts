/** The sign-up check over HTTP: no account without a good token once the keys are set. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { count } from "drizzle-orm";
import { createApp } from "../../server/app";
import { db, resetDb } from "../helpers/testDb";
import { users } from "@shared/schema";

let app: Express;
const realFetch = globalThis.fetch;
let reply: unknown;

function switchOn() {
  vi.stubEnv("TURNSTILE_SITE_KEY", "0x4AAAAAAAexampleSite");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "0x4AAAAAAAexampleSecretValue");
  vi.stubEnv("CANONICAL_HOST", "coffeeshop.chat");
}
const signUp = (extra = {}) =>
  request(app).post("/api/users/anonymous").send({ username: "HumanOne", interests: ["Music"], ageAttested: true, ...extra });
const accounts = async () => (await db.select({ n: count() }).from(users))[0].n;

beforeAll(async () => {
  switchOn();
  ({ app } = await createApp()); // the page policy is fixed when the app is made
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await resetDb();
  const { createUserLimiter } = await import("../../server/security");
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) await (createUserLimiter as any).resetKey(ip);
  vi.stubEnv("INVITE_GATE_ENABLED", "false");
  reply = { success: true, hostname: "coffeeshop.chat", action: "signup" };
  vi.stubGlobal("fetch", vi.fn(async (url: any, init: any) =>
    String(url).includes("siteverify") ? new Response(JSON.stringify(reply)) : realFetch(url, init)));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("switched off", () => {
  it("signs people up as before, and says there is no check", async () => {
    expect((await signUp()).status).toBe(200);
    expect((await request(app).get("/api/signup/check")).body).toEqual({ siteKey: null });
    expect((await request(app).get("/human-check")).status).toBe(404);
  });
});

describe("switched on", () => {
  beforeEach(switchOn);

  it("gives out the site key and the apps' page, never the secret", async () => {
    const check = await request(app).get("/api/signup/check");
    expect(check.body).toEqual({ siteKey: "0x4AAAAAAAexampleSite" });
    const page = await request(app).get("/human-check?theme=dark");
    expect(page.status).toBe(200);
    expect(page.text).toContain("0x4AAAAAAAexampleSite");
    expect(page.text).not.toContain("SecretValue");
    expect(page.headers["content-security-policy"]).toMatch(/frame-src https:\/\/challenges\.cloudflare\.com/);
    expect(page.headers["content-security-policy"]).toMatch(/script-src [^;]*https:\/\/challenges\.cloudflare\.com/);
  });

  it("creates the account with a good token", async () => {
    expect((await signUp({ turnstileToken: "good" })).status).toBe(200);
    expect(await accounts()).toBe(1);
  });

  it("creates nothing without a token, with a bad one, or when Cloudflare refuses our secret", async () => {
    const missing = await signUp();
    expect([missing.status, missing.body.code]).toEqual([403, "HUMAN_CHECK_REQUIRED"]);
    reply = { success: false, "error-codes": ["invalid-input-response"] };
    const bad = await signUp({ turnstileToken: "bad" });
    expect([bad.status, bad.body.code]).toEqual([403, "HUMAN_CHECK_FAILED"]);
    reply = { success: false, "error-codes": ["invalid-input-secret"] };
    const ours = await signUp({ turnstileToken: "good" });
    expect([ours.status, ours.body.code]).toEqual([503, "HUMAN_CHECK_UNAVAILABLE"]);
    expect(await accounts()).toBe(0);
  });

  it("refuses everyone when only one key is set", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect((await signUp({ turnstileToken: "good" })).status).toBe(503);
    expect((await request(app).get("/api/signup/check")).status).toBe(503);
  });

  it("does not say whether an invitation code is good before the check passes", async () => {
    vi.stubEnv("INVITE_GATE_ENABLED", "true");
    const res = await signUp({ inviteCode: "AAAA-BBBB" });
    expect(res.body.code).toBe("HUMAN_CHECK_REQUIRED");
  });
});
