import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { storage } from "../../server/storage";

beforeEach(async () => { await resetDb(); });

describe("storage.logAdminAction", () => {
  it("is fail-soft: an audit-write failure returns null instead of throwing", async () => {
    // Nonexistent adminId violates the FK -> the insert fails. The admin action
    // it audits has already committed by the time this runs, so a throw here
    // would turn a successful action into a client-visible 500.
    const result = await storage.logAdminAction({
      adminId: "00000000-0000-0000-0000-000000000000",
      action: "test_action",
      targetType: "user",
      targetId: "00000000-0000-0000-0000-000000000001",
      details: {},
      ipAddress: "hashed",
    });
    expect(result).toBeNull();
  });
});
