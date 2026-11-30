import { describe, it, expect } from "vitest";
import { sendInviteCodeEmail } from "../../server/emailService";

describe("sendInviteCodeEmail", () => {
  it("returns false (does not throw) when email is not configured", async () => {
    // Test env has no RESEND_API_KEY -> fail-soft path.
    expect(await sendInviteCodeEmail("someone@example.com", "ABCD2345")).toBe(false);
  });
});
