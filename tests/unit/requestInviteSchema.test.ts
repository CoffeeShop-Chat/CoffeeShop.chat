import { describe, it, expect } from "vitest";
import { requestInviteSchema } from "@shared/schema";

describe("requestInviteSchema", () => {
  it("accepts a valid request and normalizes the email", () => {
    const r = requestInviteSchema.parse({ email: "  Person@Example.COM ", message: "hi", ageAttested: true });
    expect(r.email).toBe("person@example.com");
  });
  it("accepts a missing message", () => {
    expect(requestInviteSchema.safeParse({ email: "a@b.co", ageAttested: true }).success).toBe(true);
  });
  it("rejects a bad email", () => {
    expect(requestInviteSchema.safeParse({ email: "not-an-email", ageAttested: true }).success).toBe(false);
  });
  it("rejects ageAttested false or missing", () => {
    expect(requestInviteSchema.safeParse({ email: "a@b.co", ageAttested: false }).success).toBe(false);
    expect(requestInviteSchema.safeParse({ email: "a@b.co" }).success).toBe(false);
  });
  it("rejects a message over 500 chars", () => {
    expect(requestInviteSchema.safeParse({ email: "a@b.co", message: "x".repeat(501), ageAttested: true }).success).toBe(false);
  });
});
