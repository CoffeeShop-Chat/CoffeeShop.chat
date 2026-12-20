/**
 * The home page must go through the nonce-injecting fallback like every other
 * page. express.static used to answer `/` (and `/index.html`) itself, so the
 * inline analytics loader on the landing page had no CSP nonce and the
 * browser blocked it (found 2026-12-16 when GA4 was switched on).
 */
import { describe, it, expect, beforeAll } from "vitest";
import express from "express";
import request from "supertest";
import fs from "fs";
import os from "os";
import path from "path";
import { compilePage, staticFiles } from "../../server/staticServing";

let app: express.Express;
const js = "console.log(1);".repeat(200);
const css = ".test{color:red}".repeat(150);

beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "static-serving-"));
  fs.writeFileSync(path.join(dir, "index.html"), "<html><script>raw</script></html>");
  fs.writeFileSync(path.join(dir, "robots.txt"), "User-agent: *");
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "assets", "app-abc123.js"), "console.log(1)");
  fs.writeFileSync(path.join(dir, "assets", "main-Ab89_kd1.js"), js);
  fs.writeFileSync(path.join(dir, "assets", "main-Ab89_kd1.css"), css);
  app = express();
  app.use(staticFiles(dir));
  app.use("*", (_req, res) => { res.send("FALLBACK"); });
});

describe("static file serving", () => {
  it("sends / to the nonce-injecting fallback", async () => {
    const res = await request(app).get("/");
    expect(res.text).toBe("FALLBACK");
  });

  it("sends /index.html to the fallback too", async () => {
    const res = await request(app).get("/index.html");
    expect(res.text).toBe("FALLBACK");
  });

  it("still serves other files directly", async () => {
    const res = await request(app).get("/robots.txt");
    expect(res.text).toBe("User-agent: *");
  });

  it("answers 404 for a missing build file instead of the page", async () => {
    // A tab opened before a deploy asks for code files the new build no longer
    // has. Answering with index.html (200, text/html) made the browser fail to
    // run it and the app crashed into its error screen (2026-12-17).
    const res = await request(app).get("/assets/ProfileTab-oldhash.js");
    expect(res.status).toBe(404);
    expect(res.text).not.toBe("FALLBACK");
  });

  it("serves gzip for the exact script and honors conditional requests", async () => {
    const url = "/assets/main-Ab89_kd1.js?v=1";
    const r = await request(app).get(url).set("Accept-Encoding", "gzip").expect(200);
    expect(r.headers["content-encoding"]).toBe("gzip");
    expect(r.headers["content-type"]).toMatch(/javascript/);
    expect(r.headers.vary).toContain("Accept-Encoding");
    expect(r.text ?? r.body.toString()).toBe(js);
    await request(app).get(url).set("Accept-Encoding", "gzip").set("If-None-Match", r.headers.etag).expect(304);
    const identity = await request(app).get(url).set("Accept-Encoding", "gzip;q=0, identity")
      .set("If-None-Match", r.headers.etag).expect(200);
    expect(identity.headers["content-encoding"]).toBeUndefined();
    expect(identity.headers.vary).toContain("Accept-Encoding");
  });

  it("negotiates Brotli and CSS type, preserving byte ranges and the compression opt-out", async () => {
    const url = "/assets/main-Ab89_kd1.css";
    const r = await request(app).head(url).set("Accept-Encoding", "gzip;q=0.5, br").expect(200);
    expect(r.headers["content-encoding"]).toBe("br");
    expect(r.headers["content-type"]).toMatch(/text\/css/);
    const plain = await request(app).get(url).set("x-no-compression", "1").expect(200);
    expect(plain.text).toBe(css);
    const part = await request(app).get(url).set("Range", "bytes=0-9").expect(206);
    expect(part.text).toBe(css.slice(0, 10));
    expect(part.headers["content-encoding"]).toBeUndefined();
  });

  it("still serves build files that exist", async () => {
    const res = await request(app).get("/assets/app-abc123.js");
    expect(res.status).toBe(200);
  });
});

describe("compiled app shell", () => {
  it("stamps fresh nonces without changing external script tags", () => {
    const render = compilePage('<html><head><style>body{}</style></head><body><script>init()</script><script src="/app.js"></script></body></html>');
    const first = render("firstNonce");
    const second = render("secondNonce");
    expect(first).toContain('content="firstNonce"');
    expect(first).toContain('<style nonce="firstNonce">');
    expect(first).toContain('<script nonce="firstNonce">');
    expect(first).toContain('<script src="/app.js">');
    expect(second).not.toContain("firstNonce");
    expect(second).toContain('nonce="secondNonce"');
  });
});
