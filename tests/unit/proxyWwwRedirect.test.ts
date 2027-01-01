/**
 * https://www.coffeeshop.chat had DNS but no certificate, so browsers showed an
 * error (found 2027-01-02). The proxy must answer for that name, and only send
 * people on: serving the app there too would give one person two sets of
 * cookies, one per host name.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const caddyfile = readFileSync(fileURLToPath(new URL("../../deploy/Caddyfile", import.meta.url)), "utf8");

describe("the www address", () => {
  const block = caddyfile.match(/^www\.coffeeshop\.chat \{\n([\s\S]*?)^\}$/m)?.[1];

  it("sends people to the main address, keeping path and query", () => {
    expect(block?.trim()).toBe("redir https://coffeeshop.chat{uri} permanent");
  });
});
