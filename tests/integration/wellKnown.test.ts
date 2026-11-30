import { describe, it, expect, beforeAll, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";

// The current Android debug-signing cert SHA-256 fingerprint (colon-hex, uppercase).
// Served as the default when ANDROID_CERT_SHA256_FINGERPRINTS is unset.
const DEBUG_FP =
  "FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C";

let app: Express;
beforeAll(async () => {
  ({ app } = await createApp());
});

// Android App Links (Digital Asset Links): Google's verifier fetches this file
// anonymously over https to confirm coffeeshop.chat delegates link-handling to the
// app. It must be a public, unauthenticated JSON GET that the SPA/static catch-all
// never swallows.
describe("GET /.well-known/assetlinks.json (Android App Links)", () => {
  const prevFp = process.env.ANDROID_CERT_SHA256_FINGERPRINTS;
  const prevNodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    if (prevFp === undefined) delete process.env.ANDROID_CERT_SHA256_FINGERPRINTS;
    else process.env.ANDROID_CERT_SHA256_FINGERPRINTS = prevFp;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  });

  it("returns 200 application/json with the package name and default debug fingerprint", async () => {
    delete process.env.ANDROID_CERT_SHA256_FINGERPRINTS;
    const res = await request(app).get("/.well-known/assetlinks.json");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].relation).toEqual(["delegate_permission/common.handle_all_urls"]);
    const target = res.body[0].target;
    expect(target.namespace).toBe("android_app");
    expect(target.package_name).toBe("com.coffeeshopmobile");
    expect(target.sha256_cert_fingerprints).toContain(DEBUG_FP);
  });

  it("is cacheable (public, max-age=3600) and needs no auth/CSRF", async () => {
    delete process.env.ANDROID_CERT_SHA256_FINGERPRINTS;
    const res = await request(app).get("/.well-known/assetlinks.json");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toMatch(/max-age=3600/);
  });

  it("serves env-provided fingerprints (comma-separated, trimmed, empties dropped) when set", async () => {
    process.env.ANDROID_CERT_SHA256_FINGERPRINTS = " AA:BB , , CC:DD ";
    const res = await request(app).get("/.well-known/assetlinks.json");
    expect(res.status).toBe(200);
    expect(res.body[0].target.sha256_cert_fingerprints).toEqual(["AA:BB", "CC:DD"]);
  });

  it("in PRODUCTION with the env unset -> empty fingerprint list (never the debug cert)", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.ANDROID_CERT_SHA256_FINGERPRINTS;
    const res = await request(app).get("/.well-known/assetlinks.json");
    expect(res.status).toBe(200);
    // Valid JSON, same shape — only the fingerprint list is empty until a real
    // upload/Play-signing fingerprint is configured. App-Links verification
    // simply won't succeed, but a debug-signed build can never claim the domain.
    expect(res.body[0].target.sha256_cert_fingerprints).toEqual([]);
  });

  it("in PRODUCTION with the env set -> serves the env fingerprints", async () => {
    process.env.NODE_ENV = "production";
    process.env.ANDROID_CERT_SHA256_FINGERPRINTS = "AA:BB:CC";
    const res = await request(app).get("/.well-known/assetlinks.json");
    expect(res.status).toBe(200);
    expect(res.body[0].target.sha256_cert_fingerprints).toEqual(["AA:BB:CC"]);
  });
});
