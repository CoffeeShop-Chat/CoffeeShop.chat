/**
 * The mobile app sends its session token in the address of its live connection
 * (`/ws?token=...`). Caddy writes the address, query included, into every line
 * about a request that failed, and a 502 while the app restarts is enough: 20
 * such lines sat in the proxy's log on production on 2026-12-31. The proxy's
 * settings must blank the token in whatever it logs.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const caddyfile = readFileSync(fileURLToPath(new URL("../../deploy/Caddyfile", import.meta.url)), "utf8");
// Comments explain; only the settings count.
const settings = caddyfile.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");
const globalOptions = settings.slice(settings.indexOf("{"), settings.indexOf("coffeeshop.chat {"));
const site = settings.slice(settings.indexOf("coffeeshop.chat {"));

describe("what the proxy writes to its log", () => {
  it("blanks the token in the address of every logged request", () => {
    expect(globalOptions).toMatch(/log\s*\{\s*format filter\s*\{/);
    expect(globalOptions).toMatch(/request>uri\s+query\s*\{\s*replace\s+token\s+REDACTED\s*\}/);
    expect(globalOptions).toMatch(/wrap json/);
  });

  it("has no access log on the site, which would record every address", () => {
    expect(site).not.toMatch(/^\s*log\b/m);
  });
});
