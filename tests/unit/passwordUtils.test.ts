import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateSecurePassword, validateEmail } from "../../server/passwordUtils";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

describe("generateSecurePassword", () => {
  it("uses crypto, not Math.random (source guard)", () => {
    const src = readFileSync(resolve(__dirname, "../../server/passwordUtils.ts"), "utf8");
    expect(src.includes("Math.random()")).toBe(false);
  });
  it("produces unique, length-correct passwords with mixed char classes", () => {
    const pwds = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = generateSecurePassword(16);
      expect(p).toHaveLength(16);
      expect(/[a-z]/.test(p)).toBe(true);
      expect(/[A-Z]/.test(p)).toBe(true);
      expect(/[0-9]/.test(p)).toBe(true);
      expect(/[!@#$%^&*()\-_=+[\]{}]/.test(p)).toBe(true);
      pwds.add(p);
    }
    expect(pwds.size).toBe(50);
  });
});

describe("validateEmail", () => {
  it("accepts addresses with aliases and subdomains", () => {
    expect(validateEmail("alex+chat@team.example.org")).toBe(true);
  });

  it("rejects invalid domains, whitespace, non-strings and oversized input", () => {
    for (const value of [null, {}, "a@@b.org", "a@b", "@b.org", "a@.org", "a@b.", "a@b..com",
      "a@b.org\n", "a b@c.org", "a".repeat(255) + "@b.org"]) {
      expect(validateEmail(value)).toBe(false);
    }
  });
});
