import { describe, it, expect } from "vitest";
import { hashQuestion, normalizeQuestion } from "../../server/triviaDeduplication";

describe("hashQuestion", () => {
  it("is stable for the same normalized text", () => {
    expect(hashQuestion("What is 2+2?")).toBe(hashQuestion("What is 2+2?"));
  });
  it("ignores case, punctuation, and whitespace (matches normalizeQuestion)", () => {
    expect(hashQuestion("What is 2+2?")).toBe(hashQuestion("  what   is 2+2  "));
  });
  it("differs for different questions", () => {
    expect(hashQuestion("Capital of France?")).not.toBe(hashQuestion("Capital of Spain?"));
  });
  it("returns a 64-char hex string (sha-256)", () => {
    expect(hashQuestion("anything")).toMatch(/^[a-f0-9]{64}$/);
  });
  it("normalizeQuestion still strips punctuation/case/space", () => {
    expect(normalizeQuestion("  Hello, WORLD!? ")).toBe("hello world");
  });
});
