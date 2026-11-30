import { describe, it, expect } from "vitest";
import { createHash } from "crypto";
import { AppAttestVerifier, type AppAttestKeyStore, type VerifyAssertion } from "../../server/appAttestVerifier";

const APP_ID = "TEAMID1234.chat.coffeeshop.app";
const USER = "user-1";
const NONCE = "noncevalue";

function tokenFor(keyId: string, assertion: string): string {
  return Buffer.from(JSON.stringify({ keyId, assertion }), "utf8").toString("base64");
}

// A keyStore stub with one registered key owned by USER.
function keyStore(over: Partial<AppAttestKeyStore> = {}): AppAttestKeyStore & { advanced: number[] } {
  const advanced: number[] = [];
  return {
    advanced,
    get: async (keyId) => (keyId === "k1" ? { userId: USER, publicKey: "PUB", signCount: 2 } : undefined),
    advanceSignCount: async (_keyId, n) => { advanced.push(n); return n >= 2; }, // mimic rollback rule vs stored 2
    ...over,
  };
}

const okAssertion: VerifyAssertion = async () => ({ signCount: 3 });

describe("AppAttestVerifier", () => {
  it("returns true for a valid ios assertion and advances the counter", async () => {
    const ks = keyStore();
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: ks, verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).toBe(true);
    expect(ks.advanced).toEqual([3]);
  });

  it("passes clientDataHash = sha256(nonce) and the configured appId to verifyAssertion", async () => {
    let seen: any = null;
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: async (a) => { seen = a; return { signCount: 3 }; } });
    await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE);
    expect(seen.expectedAppId).toBe(APP_ID);
    expect(seen.publicKey).toBe("PUB");
    expect(Buffer.isBuffer(seen.clientDataHash)).toBe(true);
    expect(seen.clientDataHash.equals(createHash("sha256").update(NONCE).digest())).toBe(true);
  });

  it("returns false for a non-ios platform", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "android", USER, NONCE)).toBe(false);
  });

  it("returns false for an unparseable token", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify("@@not-base64-json@@", "ios", USER, NONCE)).toBe(false);
  });

  it("returns false for an unknown keyId", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("nope", "ASSERT"), "ios", USER, NONCE)).toBe(false);
  });

  it("returns false when the key belongs to another user", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", "someone-else", NONCE)).toBe(false);
  });

  it("returns false when verifyAssertion throws (bad signature / app-id)", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: async () => { throw new Error("bad sig"); } });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).toBe(false);
  });

  it("returns false on counter rollback (advanceSignCount false)", async () => {
    const ks = keyStore({ advanceSignCount: async () => false });
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: ks, verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).toBe(false);
  });

  it("returns false (never throws) when the key store throws", async () => {
    const ks = keyStore({ get: async () => { throw new Error("db down"); } });
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: ks, verifyAssertion: okAssertion });
    await expect(v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).resolves.toBe(false);
  });
});
