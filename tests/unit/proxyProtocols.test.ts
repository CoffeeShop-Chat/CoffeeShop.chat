/**
 * Caddy offers HTTP/3 to every visitor by itself, but it needs UDP port 443,
 * which docker-compose.prod.yml does not publish. A phone that believed the
 * offer lost about a second trying it on a weak link (iPhone log, 2027-01-01).
 * Offer only what can be reached: either no HTTP/3, or the port as well.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");

describe("what the proxy offers", () => {
  const caddyfile = read("deploy/Caddyfile");
  const globalOptions = caddyfile.slice(0, caddyfile.indexOf("coffeeshop.chat {"));
  const site = caddyfile.slice(caddyfile.indexOf("coffeeshop.chat {"));
  const udp = /443:443\/udp/.test(read("docker-compose.prod.yml"));
  const http3Off = /servers\s*\{\s*protocols h1 h2\s*\}/.test(globalOptions);

  it("offers HTTP/3 only when its port is published", () => {
    expect(http3Off).toBe(!udp);
  });

  it("tells browsers and phones that remember the old offer to forget it", () => {
    expect(/^\theader Alt-Svc clear$/m.test(site)).toBe(http3Off);
  });
});
