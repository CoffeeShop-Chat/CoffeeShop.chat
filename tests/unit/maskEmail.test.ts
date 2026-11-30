import { describe, it, expect } from "vitest";
import { maskEmail } from "../../server/emailService";

describe("maskEmail", () => {
  it("masks the local part, keeping first char and domain", () => {
    expect(maskEmail("alice@example.com")).toBe("a***@example.com");
  });
  it("masks single-char local parts without leaking them", () => {
    expect(maskEmail("a@example.com")).toBe("*@example.com");
  });
  it("returns a safe placeholder for malformed input", () => {
    expect(maskEmail("not-an-email")).toBe("***");
    expect(maskEmail("")).toBe("***");
  });
  it("returns a safe placeholder for non-string input (null-safe)", () => {
    // Callers (e.g. admin logs) may pass req.body values of unknown type.
    expect(maskEmail(undefined)).toBe("***");
    expect(maskEmail(null)).toBe("***");
    expect(maskEmail(12345)).toBe("***");
  });
});
