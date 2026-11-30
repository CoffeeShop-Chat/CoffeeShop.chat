import { describe, it, expect } from "vitest";
import { PlayIntegrityVerifier, type DecodedIntegrityPayload } from "../../server/playIntegrityVerifier";

const PKG = "chat.coffeeshop.app";
const NONCE = "the-expected-nonce";

function goodPayload(): DecodedIntegrityPayload {
  return {
    requestDetails: { requestPackageName: PKG, nonce: NONCE, timestampMillis: String(Date.now()) },
    appIntegrity: { appRecognitionVerdict: "PLAY_RECOGNIZED" },
    deviceIntegrity: { deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY", "MEETS_BASIC_INTEGRITY"] },
  };
}
const verifierWith = (p: DecodedIntegrityPayload | (() => Promise<DecodedIntegrityPayload>)) =>
  new PlayIntegrityVerifier({ packageName: PKG, decode: typeof p === "function" ? p : async () => p });

describe("PlayIntegrityVerifier", () => {
  it("accepts a genuine, recognized, correctly-bound, fresh token", async () => {
    expect(await verifierWith(goodPayload()).verify("tok", "android", "u1", NONCE)).toBe(true);
  });
  it("rejects iOS (App Attest is Phase 2c)", async () => {
    expect(await verifierWith(goodPayload()).verify("tok", "ios", "u1", NONCE)).toBe(false);
  });
  it("rejects a nonce mismatch (replay/rebinding)", async () => {
    expect(await verifierWith(goodPayload()).verify("tok", "android", "u1", "other-nonce")).toBe(false);
  });
  it("rejects a wrong package name", async () => {
    const p = goodPayload(); p.requestDetails!.requestPackageName = "com.evil.app";
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects when the app is not Play-recognized", async () => {
    const p = goodPayload(); p.appIntegrity!.appRecognitionVerdict = "UNRECOGNIZED_VERSION";
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects when device integrity is not met (emulator/rooted)", async () => {
    const p = goodPayload(); p.deviceIntegrity!.deviceRecognitionVerdict = ["MEETS_BASIC_INTEGRITY"];
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
    const p2 = goodPayload(); p2.deviceIntegrity!.deviceRecognitionVerdict = [];
    expect(await verifierWith(p2).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects a stale token (> 5 min)", async () => {
    const p = goodPayload(); p.requestDetails!.timestampMillis = String(Date.now() - 6 * 60 * 1000);
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("fails closed when decode throws (Google error / malformed)", async () => {
    const v = verifierWith(async () => { throw new Error("google down"); });
    expect(await v.verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects a future-dated token (> 5 min clock skew)", async () => {
    const p = goodPayload(); p.requestDetails!.timestampMillis = String(Date.now() + 6 * 60 * 1000);
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("rejects a non-numeric / missing timestamp", async () => {
    const p = goodPayload(); p.requestDetails!.timestampMillis = "not-a-number";
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
    const p2 = goodPayload(); delete p2.requestDetails!.timestampMillis;
    expect(await verifierWith(p2).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
  it("fails closed on missing requestDetails/appIntegrity/deviceIntegrity (invalid token)", async () => {
    expect(await verifierWith({}).verify("tok", "android", "u1", NONCE)).toBe(false);
    const p = goodPayload(); delete p.appIntegrity;
    expect(await verifierWith(p).verify("tok", "android", "u1", NONCE)).toBe(false);
  });
});
