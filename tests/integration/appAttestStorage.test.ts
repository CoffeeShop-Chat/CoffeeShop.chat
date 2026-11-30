import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { storage } from "../../server/storage";

beforeEach(async () => { await resetDb(); });

async function seedUserId(username: string): Promise<string> {
  const [u] = await db.insert(users).values({ username, isRegistered: true }).returning();
  return u.id;
}

describe("app attest key storage", () => {
  it("creates a key and reads it back", async () => {
    const userId = await seedUserId("aa_create");
    await storage.createAppAttestKey({ userId, keyId: "k1", publicKey: "PUB", signCount: 0 });
    const key = await storage.getAppAttestKey("k1");
    expect(key?.userId).toBe(userId);
    expect(key?.publicKey).toBe("PUB");
    expect(key?.signCount).toBe(0);
  });

  it("same-user re-attest upserts publicKey/signCount", async () => {
    const userId = await seedUserId("aa_upsert");
    await storage.createAppAttestKey({ userId, keyId: "k2", publicKey: "OLD", signCount: 5 });
    await storage.createAppAttestKey({ userId, keyId: "k2", publicKey: "NEW", signCount: 0 });
    const key = await storage.getAppAttestKey("k2");
    expect(key?.publicKey).toBe("NEW");
    expect(key?.signCount).toBe(0);
  });

  it("advanceAppAttestSignCount: equal and forward succeed, rollback fails", async () => {
    const userId = await seedUserId("aa_counter");
    await storage.createAppAttestKey({ userId, keyId: "k3", publicKey: "PUB", signCount: 3 });
    expect(await storage.advanceAppAttestSignCount("k3", 3)).toBe(true);  // equal (idempotent retry)
    expect(await storage.advanceAppAttestSignCount("k3", 5)).toBe(true);  // forward
    expect(await storage.advanceAppAttestSignCount("k3", 4)).toBe(false); // rollback < 5
    expect((await storage.getAppAttestKey("k3"))?.signCount).toBe(5);
    expect(await storage.advanceAppAttestSignCount("missing", 1)).toBe(false);
  });

  it("consumeAppAttestChallenge is single-use and user-scoped and expiry-checked", async () => {
    const userId = await seedUserId("aa_chal");
    const other = await seedUserId("aa_chal_other");
    await storage.createAppAttestChallenge({ challenge: "C1", userId, expiresAt: new Date(Date.now() + 60_000) });
    expect(await storage.consumeAppAttestChallenge("C1", other)).toBe(false); // wrong user
    expect(await storage.consumeAppAttestChallenge("C1", userId)).toBe(true); // consumed
    expect(await storage.consumeAppAttestChallenge("C1", userId)).toBe(false); // already used

    await storage.createAppAttestChallenge({ challenge: "C2", userId, expiresAt: new Date(Date.now() - 1) });
    expect(await storage.consumeAppAttestChallenge("C2", userId)).toBe(false); // expired
  });
});
