import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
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
 * Static files from the built client — except the page itself. `/` and
 * `/index.html` must fall through to the HTML fallback in server/index.ts,
 * which adds the CSP nonce to inline scripts (the analytics loader). When
 * express.static answered them, the landing page went out without nonces and
 * the browser blocked its inline script (found 2026-12-16).
 */
export function staticFiles(distPath: string): RequestHandler {
  const assets = compressedAssets(distPath);
  const serve = express.static(distPath, { index: false });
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
            return res.send(asset[encoding]);
          }
        }
      }
      return serve(req, res, () => res.status(404).type("text/plain").send("Not found"));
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
