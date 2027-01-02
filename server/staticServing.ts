import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { parse } from "node-html-parser";
import express, { type RequestHandler } from "express";

// This process serves a fixed build. Compress Vite's static scripts and
// styles once, before listening. HTML contains per-response nonces and
// must never be shared. Other assets retain normal express.static behavior.
function compressedAssets(distPath: string) {
  const assets = new Map<string, { gzip: Buffer; br: Buffer }>();
  const dir = join(distPath, "assets");
  if (!existsSync(dir)) return assets;
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^[\w.-]+\.(js|css)$/.test(file.name) || file.name.startsWith(".")) continue;
    const bytes = readFileSync(join(dir, file.name));
    if (bytes.length < 1024) continue;
    assets.set("/assets/" + file.name, {
      gzip: gzipSync(bytes),
      br: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
    });
  }
  return assets;
}

/**
 * Cache-Control for a file that exists, by its address; undefined leaves
 * express.static's default (keep nothing without asking the server again).
 *
 * A script, style or font that Vite emitted carries a content hash in its name
 * (`index-R-cpQYK6.js`: a dash, eight base64url characters, the extension), so
 * its bytes never change and the browser may keep it for a year. Only those
 * three kinds, and only directly under /assets: client/public/assets is copied
 * there as it is, and a picture such as `logo-cup-dark.svg` has the same shape
 * of name without being fingerprinted (the folder holds pictures only, pinned
 * in tests/unit/staticServing.test.ts).
 *
 * Call it only for a file that is being served. The old rule ran in front of
 * the file handler and put the year on a 404 as well.
 */
export function cacheControlFor(urlPath: string): string | undefined {
  if (/^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|ttf|otf|eot)$/.test(urlPath)) {
    return "public, max-age=31536000, immutable";
  }
  if (/\.(?:jpg|jpeg|png|gif|svg|webp|avif|ico)$/.test(urlPath)) return "public, max-age=2592000"; // 30 days
  if (/\.html$/.test(urlPath)) return "no-cache, no-store, must-revalidate";
  return undefined;
}

const POLICY_PAGES: Record<string, string> = {
  "/TOS.md": "/terms",
  "/PRIVACY.md": "/privacy",
  "/CHILD-SAFETY.md": "/child-safety",
  "/DELETE-ACCOUNT.md": "/delete-account",
  "/legal/archive/index.md": "/legal/archive",
};

/**
 * The page that draws a policy file, or undefined for any other path. The
 * same pairs as `policyHref` in client/src/lib/policyPages.ts. The result is
 * always a fixed path on this site, never anything taken from the request
 * beyond a plain file name.
 */
export function readablePageFor(urlPath: string): string | undefined {
  if (POLICY_PAGES[urlPath]) return POLICY_PAGES[urlPath];
  const archived = urlPath.match(/^\/legal\/archive\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\.md$/);
  return archived && !archived[1].includes("..") ? `/legal/archive/${archived[1]}` : undefined;
}

/**
 * Static files from the built client — except the page itself. `/` and
 * `/index.html` must fall through to the HTML fallback in server/index.ts,
 * which adds the CSP nonce to inline scripts (the analytics loader). When
 * express.static answered them, the landing page went out without nonces and
 * the browser blocked its inline script (found 2026-12-16).
 */
export function staticFiles(distPath: string): RequestHandler {
  const assets = compressedAssets(distPath);
  const serve = express.static(distPath, {
    index: false,
    // A folder without an index page goes on to the app as it is. The default
    // redirect turned /legal/archive into /legal/archive/ on the way.
    redirect: false,
    setHeaders: (res, filePath) => {
      const cache = cacheControlFor("/" + relative(distPath, filePath).split(sep).join("/"));
      if (cache) res.setHeader("Cache-Control", cache);
    },
  });
  return (req, res, next) => {
    if (req.path === "/index.html") return next();
    // A build file that doesn't exist is a 404, never the page: a tab opened
    // before a deploy asks for code files the new build has replaced, and an
    // HTML answer made its code-loading crash into the error screen instead of
    // failing cleanly (which the client turns into one reload; 2026-12-17).
    if (req.path.startsWith("/assets/")) {
      const asset = assets.get(req.path);
      if (asset && (req.method === "GET" || req.method === "HEAD")) {
        res.vary("Accept-Encoding");
        if (!req.headers.range && !req.headers["x-no-compression"]) {
          const encoding = req.acceptsEncodings("br", "gzip", "identity");
          if (encoding === "gzip" || encoding === "br") {
            res.type(req.path.endsWith(".js") ? "js" : "css");
            res.setHeader("Content-Encoding", encoding);
            const cache = cacheControlFor(req.path);
            if (cache) res.setHeader("Cache-Control", cache);
            return res.send(asset[encoding]);
          }
        }
      }
      // Never kept: the same name may exist after the next deploy.
      return serve(req, res, () => res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found"));
    }
    // A policy file is Markdown source, wrapped by hand: a browser shows it as
    // raw text whose lines break in odd places on a phone. A person who opens
    // one (a link in the app, an old bookmark) is sent to the page that draws
    // it. A program asks without "text/html" (the apps, the site's own fetch,
    // curl) and gets the file as before.
    if (req.method === "GET" || req.method === "HEAD") {
      const page = readablePageFor(req.path);
      if (page) {
        // The answer depends on who asks, so a cache must keep the two apart.
        res.vary("Accept");
        if (/\btext\/html\b/i.test(String(req.headers.accept ?? ""))) {
          res.setHeader("Cache-Control", "no-store");
          return res.redirect(302, page);
        }
      }
    }
    return serve(req, res, next);
  };
}

// The deployed bundle is immutable for the lifetime of this process. Parse
// each shell once, while keeping the CSP nonce unique to each HTTP response.
export function compilePage(html: string) {
  const marker = "__COFFEE_REQUEST_NONCE__";
  if (html.includes(marker)) throw new Error("Reserved nonce placeholder in index.html");
  const root = parse(html);
  const head = root.querySelector("head");
  if (!head) throw new Error("Missing head in index.html");
  head.appendChild(parse(`<meta name="csp-nonce" content="${marker}">`));
  for (const node of root.querySelectorAll("script, style")) {
    if (!node.getAttribute("src") && !node.getAttribute("href") && !node.getAttribute("nonce")) {
      node.setAttribute("nonce", marker);
    }
  }
  const parts = root.toString().split(marker);
  return (nonce: string) => parts.join(nonce);
}
