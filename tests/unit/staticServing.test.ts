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
import { cacheControlFor, compilePage, staticFiles } from "../../server/staticServing";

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
  // What a real build holds besides scripts and styles: a font Vite emitted
  // with a content hash, and files copied as they are from client/public.
  fs.writeFileSync(path.join(dir, "assets", "bricolage-grotesque-latin-Cv4Ce5bv.woff2"), "font-bytes");
  fs.writeFileSync(path.join(dir, "assets", "logo-cup-dark.svg"), "<svg/>");
  fs.writeFileSync(path.join(dir, "TOS.md"), "# Terms");
  for (const name of ["PRIVACY.md", "CHILD-SAFETY.md", "DELETE-ACCOUNT.md", "notes.md"]) {
    fs.writeFileSync(path.join(dir, name), `# ${name}`);
  }
  fs.writeFileSync(path.join(dir, "waiting.html"), "<html>wait</html>");
  fs.mkdirSync(path.join(dir, "legal", "archive"), { recursive: true });
  fs.writeFileSync(path.join(dir, "legal", "archive", "index.md"), "# Legal document archive");
  fs.writeFileSync(path.join(dir, "legal", "archive", "TOS-beta-1.3_2026-12-31.md"), "# Terms, an earlier version");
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

// A file whose name carries a content hash never changes, so the browser may
// keep it for a year. Until 2026-12-26 the rule looked for a hexadecimal hash;
// Vite's hashes use the whole base64url alphabet, so the main script and style
// went out with no Cache-Control at all and were asked for again on every visit.
describe("cache headers", () => {
  const YEAR = "public, max-age=31536000, immutable";

  it("lets the browser keep a fingerprinted script for a year, compressed or not", async () => {
    const url = "/assets/main-Ab89_kd1.js";
    const gzip = await request(app).get(url).set("Accept-Encoding", "gzip").expect(200);
    expect(gzip.headers["content-encoding"]).toBe("gzip");
    expect(gzip.headers["cache-control"]).toBe(YEAR);
    const br = await request(app).get(url).set("Accept-Encoding", "br").expect(200);
    expect(br.headers["cache-control"]).toBe(YEAR);
    const plain = await request(app).get(url).set("x-no-compression", "1").expect(200);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.headers["cache-control"]).toBe(YEAR);
  });

  it("does the same for a fingerprinted style sheet and font", async () => {
    const style = await request(app).get("/assets/main-Ab89_kd1.css").set("Accept-Encoding", "gzip").expect(200);
    expect(style.headers["cache-control"]).toBe(YEAR);
    const font = await request(app).get("/assets/bricolage-grotesque-latin-Cv4Ce5bv.woff2").expect(200);
    expect(font.headers["cache-control"]).toBe(YEAR);
  });

  it("never lets a missing build file be kept", async () => {
    // A 404 kept for a year would lock a browser out of that file name for good.
    for (const url of ["/assets/gone-Ab89_kd1.js", "/assets/gone-Cv4Ce5bv.woff2", "/assets/gone.png"]) {
      const res = await request(app).get(url).expect(404);
      expect(res.headers["cache-control"], url).toBe("no-store");
    }
  });

  it("does not take a plain name under /assets for a fingerprint", async () => {
    // client/public/assets is copied as it is: logo-cup-dark.svg has a dash and
    // eight characters before the dot, and can still change between builds.
    const logo = await request(app).get("/assets/logo-cup-dark.svg").expect(200);
    expect(logo.headers["cache-control"]).toBe("public, max-age=2592000");
    const short = await request(app).get("/assets/app-abc123.js").expect(200);
    expect(short.headers["cache-control"]).toBe("public, max-age=0");
  });

  it("checks the policy files again on every visit", async () => {
    const res = await request(app).get("/TOS.md").expect(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=0");
  });

  it("never caches a static page", async () => {
    const res = await request(app).get("/waiting.html").expect(200);
    expect(res.headers["cache-control"]).toBe("no-cache, no-store, must-revalidate");
  });

  it("recognises the names of the files production serves today", () => {
    expect(cacheControlFor("/assets/index-R-cpQYK6.js")).toBe(YEAR);
    expect(cacheControlFor("/assets/index-OLKqLOe-.css")).toBe(YEAR);
    expect(cacheControlFor("/assets/LandingPage-CqSsaOBO.js")).toBe(YEAR);
    expect(cacheControlFor("/assets/icons/icon-192.png")).toBe("public, max-age=2592000");
    expect(cacheControlFor("/firebase-messaging-sw.js")).toBeUndefined();
    expect(cacheControlFor("/assets/icons/chunk-Ab89_kd1.js")).toBeUndefined();
  });

  it("holds only pictures in client/public/assets, so every script, style and font under /assets comes from the build", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
    const copied = walk(path.resolve(__dirname, "../../client/public/assets"));
    expect(copied.length).toBeGreaterThan(0);
    expect(copied.filter((file) => /\.(js|css|woff2?|ttf|otf|eot)$/.test(file))).toEqual([]);
  });

  it("leaves the cache policy to the static file handler", () => {
    // The old rule sat in server/index.ts in front of the handler and stamped
    // its header on every answer, a 404 included.
    const index = fs.readFileSync(path.resolve(__dirname, "../../server/index.ts"), "utf8");
    expect(index).not.toContain("max-age=31536000");
    expect(index).not.toContain("max-age=2592000");
  });
});

describe("a folder without an index page", () => {
  it("goes to the app without a redirect, so /legal/archive keeps its address", async () => {
    const res = await request(app).get("/legal/archive");
    expect(res.status).toBe(200);
    expect(res.headers.location).toBeUndefined();
    expect(res.text).toBe("FALLBACK");
  });

  it("answers the same with a trailing slash, and still serves the files inside", async () => {
    expect((await request(app).get("/legal/archive/")).text).toBe("FALLBACK");
    expect((await request(app).get("/legal/archive/index.md").expect(200)).text).toBe("# Legal document archive");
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

// A policy file is Markdown source, wrapped by hand about every 100 characters.
// A browser shows it as raw text: marks, and lines that break in odd places on
// a phone. The app's Settings rows and the links inside the Terms open these
// files in the browser (found by the founder on an iPhone, 2026-12-30), so a
// person who opens one is sent to the page that draws it. A program asks
// without "text/html" and still gets the file: the apps and the site read it.
describe("a policy file opened in a browser", () => {
  const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

  it.each([
    ["/TOS.md", "/terms"],
    ["/PRIVACY.md", "/privacy"],
    ["/CHILD-SAFETY.md", "/child-safety"],
    ["/DELETE-ACCOUNT.md", "/delete-account"],
    ["/legal/archive/index.md", "/legal/archive"],
    ["/legal/archive/TOS-beta-1.3_2026-12-31.md", "/legal/archive/TOS-beta-1.3_2026-12-31"],
  ])("sends a person who opens %s to the readable page %s", async (file, page) => {
    const res = await request(app).get(file).set("Accept", BROWSER);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(page);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers.vary).toMatch(/Accept/);
  });

  it.each([
    ["the apps and the site's own fetch", "*/*"],
    ["a program that asks for Markdown", "text/markdown, text/plain"],
    ["a program that asks for JSON first", "application/json, */*"],
  ])("still gives the file itself to %s", async (_who, accept) => {
    const res = await request(app).get("/TOS.md").set("Accept", accept).expect(200);
    expect(res.text).toBe("# Terms");
    expect(res.headers["content-type"]).toMatch(/markdown/);
    // A cache must not hand the redirect to a program, or the file to a browser.
    expect(res.headers.vary).toMatch(/Accept/);
  });

  it("still gives the file to a request that names no type at all", async () => {
    const res = await request(app).get("/legal/archive/index.md").unset("Accept").expect(200);
    expect(res.text).toBe("# Legal document archive");
  });

  it("answers a HEAD from a browser the same way", async () => {
    const res = await request(app).head("/PRIVACY.md").set("Accept", BROWSER);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/privacy");
  });

  it("leaves any other Markdown file alone", async () => {
    const res = await request(app).get("/notes.md").set("Accept", BROWSER).expect(200);
    expect(res.text).toBe("# notes.md");
    expect(res.headers.location).toBeUndefined();
  });

  it("redirects only a read", async () => {
    const res = await request(app).post("/TOS.md").set("Accept", BROWSER);
    expect(res.status).not.toBe(302);
    expect(res.headers.location).toBeUndefined();
  });

  it("only ever redirects to a fixed page on this site", async () => {
    for (const odd of ["/legal/archive/..%2F..%2FTOS.md", "/legal/archive/a/b.md", "/legal/archive/.md", "//evil.example/TOS.md"]) {
      const res = await request(app).get(odd).set("Accept", BROWSER);
      const to = res.headers.location;
      if (to !== undefined) expect(to, odd).toMatch(/^\/(terms|privacy|child-safety|delete-account|legal\/archive(\/[A-Za-z0-9][A-Za-z0-9._-]*)?)$/);
    }
  });
});

