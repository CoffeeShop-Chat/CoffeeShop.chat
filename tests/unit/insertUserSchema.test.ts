import { describe, it, expect } from "vitest";
import { insertUserSchema } from "@shared/schema";

describe("insertUserSchema — privileged-field hardening", () => {
  it("strips tier/proExpiresAt/ghostMode from client input (no self-grant of Pro)", () => {
    const parsed: any = insertUserSchema.parse({
      username: "mallory",
      tier: "pro",
      proExpiresAt: new Date(Date.now() + 999_999_999),
      ghostMode: true,
    });
    expect(parsed.username).toBe("mallory");
    expect(parsed).not.toHaveProperty("tier");
    expect(parsed).not.toHaveProperty("proExpiresAt");
    expect(parsed).not.toHaveProperty("ghostMode");
  });
});
