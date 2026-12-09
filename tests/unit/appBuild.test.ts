import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import express from "express";
import { appBuildHeader, buildIdFromIndexHtml, setAppBuild } from "../../server/appBuild";
import { isNewerBuild } from "../../client/src/lib/appBuild";

// Why this exists: an admin tab left open across a deploy kept running the old
// page. On 2026-12-10 that old page took the new half-open session (password
// only) to the panel, which sent it back to the sign-in form, which had no
// second step: the admin was stuck on the sign-in form. The server now names its
// current build on every API reply, and the admin pages reload when it differs.

const BUILT_INDEX = `<!doctype html><html><head>
<link rel="stylesheet" crossorigin href="/assets/index-Bx1.css">
<script type="module" crossorigin src="/assets/index-DPPUT1-Z.js"></script>
</head><body><div id="root"></div></body></html>`;

describe("buildIdFromIndexHtml", () => {
  it("is the built page's main script", () => {
    expect(buildIdFromIndexHtml(BUILT_INDEX)).toBe("/assets/index-DPPUT1-Z.js");
  });
  it("is null when there is no module script", () => {
    expect(buildIdFromIndexHtml("<html><body></body></html>")).toBeNull();
  });
});

describe("the X-App-Build header", () => {
  afterEach(() => setAppBuild(null));
  const app = express();
  app.use(appBuildHeader);
  app.get("/api/ping", (_req, res) => res.json({ ok: true }));
  app.get("/page", (_req, res) => res.send("page"));

  it("is on API replies once the build is known", async () => {
    setAppBuild("/assets/index-DPPUT1-Z.js");
    expect((await request(app).get("/api/ping")).headers["x-app-build"]).toBe("/assets/index-DPPUT1-Z.js");
    expect((await request(app).get("/page")).headers["x-app-build"]).toBeUndefined();
  });
  it("is absent in development, where there is no built page", async () => {
    expect((await request(app).get("/api/ping")).headers["x-app-build"]).toBeUndefined();
  });
});

describe("isNewerBuild", () => {
  it("only when both are known and they differ", () => {
    expect(isNewerBuild("/assets/index-NEW.js", "/assets/index-OLD.js")).toBe(true);
    expect(isNewerBuild("/assets/index-SAME.js", "/assets/index-SAME.js")).toBe(false);
    expect(isNewerBuild(null, "/assets/index-OLD.js")).toBe(false);
    expect(isNewerBuild("/assets/index-NEW.js", null)).toBe(false);
  });
});

describe("the admin pages check it", () => {
  it("the sign-in page after the password and on load, the panel on load", async () => {
    const { readFileSync } = await import("node:fs");
    const login = readFileSync("client/src/pages/adminLogin.tsx", "utf8");
    const panel = readFileSync("client/src/pages/admin.tsx", "utf8");
    expect(login.match(/reloadIfUpdated\(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(panel).toContain("reloadIfUpdated(");
  });
});
