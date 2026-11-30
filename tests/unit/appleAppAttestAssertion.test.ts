// Offline unit test for the IN-HOUSE App Attest assertion verification
// (`verifyAssertion` from `makeAppleAppAttest`, server/appleAppAttest.ts).
//
// This exercises the security-critical signature/RP-ID/counter logic we hand-roll
// (mirroring node-app-attest's assertion algorithm, but against a PRE-HASHED
// clientDataHash). No Apple device or attestation is needed: we generate a local
// P-256 keypair and forge an assertion exactly the way an iOS device would — sign
// over nonce = SHA-256(authenticatorData || clientDataHash). The ATTESTATION /
// cert-chain path is delegated to the library and stays offline-untestable; only
// this in-house assertion verify is covered here.

import { describe, it, expect } from "vitest";
import { createHash, createSign, generateKeyPairSync, type KeyPairKeyObjectResult } from "crypto";
import cbor from "cbor";
import { makeAppleAppAttest } from "../../server/appleAppAttest";

const APP_ID = "TEAMID1234.chat.coffeeshop.app";

/** Build authenticatorData: rpIdHash(32) || flags(1) || counter(4, big-endian). */
function buildAuthData(appId: string, counter: number): Buffer {
  const rpIdHash = createHash("sha256").update(appId).digest(); // 32 bytes
  const flags = Buffer.from([0]); // 1 byte
  const counterBE = Buffer.alloc(4);
  counterBE.writeUInt32BE(counter, 0); // 4 bytes, big-endian
  return Buffer.concat([rpIdHash, flags, counterBE]);
}

/** Forge an assertion the way the iOS device does: sign over
 *  nonce = SHA-256(authenticatorData || clientDataHash), then CBOR-encode
 *  { signature, authenticatorData } and base64 it. */
function forgeAssertion(
  privateKey: KeyPairKeyObjectResult["privateKey"],
  authenticatorData: Buffer,
  clientDataHash: Buffer,
): string {
  const nonce = createHash("sha256")
    .update(Buffer.concat([authenticatorData, clientDataHash]))
    .digest();
  const signature = createSign("SHA256").update(nonce).sign(privateKey);
  const encoded = cbor.encode({ signature, authenticatorData });
  return encoded.toString("base64");
}

function p256(): KeyPairKeyObjectResult {
  return generateKeyPairSync("ec", { namedCurve: "P-256" });
}

function spkiPem(pub: KeyPairKeyObjectResult["publicKey"]): string {
  return pub.export({ type: "spki", format: "pem" }).toString();
}

describe("makeAppleAppAttest verifyAssertion (in-house)", () => {
  const { verifyAssertion } = makeAppleAppAttest(APP_ID, { allowDevelopment: false });
  const clientDataHash = createHash("sha256").update("nonce").digest(); // any 32 bytes

  it("valid assertion → resolves the embedded signCount", async () => {
    const { privateKey, publicKey } = p256();
    const authData = buildAuthData(APP_ID, 7);
    const assertion = forgeAssertion(privateKey, authData, clientDataHash);

    await expect(
      verifyAssertion({ assertion, publicKey: spkiPem(publicKey), clientDataHash, expectedAppId: APP_ID }),
    ).resolves.toEqual({ signCount: 7 });
  });

  it("tampered signature / wrong key → throws", async () => {
    const { privateKey } = p256();
    const wrong = p256(); // verify against a DIFFERENT public key
    const authData = buildAuthData(APP_ID, 7);
    const assertion = forgeAssertion(privateKey, authData, clientDataHash);

    await expect(
      verifyAssertion({
        assertion,
        publicKey: spkiPem(wrong.publicKey),
        clientDataHash,
        expectedAppId: APP_ID,
      }),
    ).rejects.toThrow();
  });

  it("wrong appId (rpIdHash mismatch) → throws", async () => {
    const { privateKey, publicKey } = p256();
    const authData = buildAuthData(APP_ID, 7);
    const assertion = forgeAssertion(privateKey, authData, clientDataHash);

    await expect(
      verifyAssertion({
        assertion,
        publicKey: spkiPem(publicKey),
        clientDataHash,
        expectedAppId: "OTHERTEAM9.chat.coffeeshop.app",
      }),
    ).rejects.toThrow();
  });

  it("malformed CBOR → throws", async () => {
    const { publicKey } = p256();
    const assertion = Buffer.from("not cbor").toString("base64");

    await expect(
      verifyAssertion({ assertion, publicKey: spkiPem(publicKey), clientDataHash, expectedAppId: APP_ID }),
    ).rejects.toThrow();
  });

  it("missing fields (empty CBOR map) → throws", async () => {
    const { publicKey } = p256();
    const assertion = cbor.encode({}).toString("base64");

    await expect(
      verifyAssertion({ assertion, publicKey: spkiPem(publicKey), clientDataHash, expectedAppId: APP_ID }),
    ).rejects.toThrow();
  });
});
