import { describe, it, expect } from "vitest";
import { StubAttestationVerifier, attestationNonce, initAttestation, getAttestationVerifier, setAttestationVerifier, CompositeAttestationVerifier } from "../../server/attestation";
import { StubAttestationVerifier as Stub } from "../../server/attestation";
import { PlayIntegrityVerifier } from "../../server/playIntegrityVerifier";

describe("StubAttestationVerifier", () => {
  const v = new StubAttestationVerifier();
  it("accepts a non-empty token with a valid platform (non-prod)", async () => {
    expect(await v.verify("tok", "android", "u1", "n")).toBe(true);
    expect(await v.verify("tok", "ios", "u1", "n")).toBe(true);
  });
  it("rejects an empty token or invalid platform", async () => {
    expect(await v.verify("", "android", "u1", "n")).toBe(false);
    expect(await v.verify("tok", "web" as any, "u1", "n")).toBe(false);
  });
  it("FAILS CLOSED in production", async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(await v.verify("tok", "android", "u1", "n")).toBe(false);
    } finally { process.env.NODE_ENV = prev; }
  });
});

describe("attestationNonce", () => {
  it("is a stable base64url SHA-256 of userId:duelId", () => {
    const a = attestationNonce("u1", "d1");
    expect(a).toBe(attestationNonce("u1", "d1"));
    expect(a).not.toBe(attestationNonce("u1", "d2"));
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe("initAttestation wiring", () => {
  it("keeps the fail-closed stub when config is absent", () => {
    setAttestationVerifier(new Stub());
    const prevSa = process.env.PLAY_INTEGRITY_SA_JSON, prevPkg = process.env.ANDROID_PACKAGE_NAME;
    delete process.env.PLAY_INTEGRITY_SA_JSON; delete process.env.ANDROID_PACKAGE_NAME;
    try {
      initAttestation();
      expect(getAttestationVerifier()).toBeInstanceOf(Stub);
    } finally {
      if (prevSa) process.env.PLAY_INTEGRITY_SA_JSON = prevSa;
      if (prevPkg) process.env.ANDROID_PACKAGE_NAME = prevPkg;
      setAttestationVerifier(new Stub());
    }
  });
  it("wires a composite routing android to the PlayIntegrityVerifier when both env vars are set", () => {
    const prevSa = process.env.PLAY_INTEGRITY_SA_JSON, prevPkg = process.env.ANDROID_PACKAGE_NAME;
    process.env.PLAY_INTEGRITY_SA_JSON = JSON.stringify({ type: "service_account", client_email: "x@y.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\\nMII\\n-----END PRIVATE KEY-----\\n", project_id: "p" });
    process.env.ANDROID_PACKAGE_NAME = "chat.coffeeshop.app";
    try {
      initAttestation();
      const v = getAttestationVerifier();
      expect(v).toBeInstanceOf(CompositeAttestationVerifier);
      expect((v as any).sub.android).toBeInstanceOf(PlayIntegrityVerifier);
    } finally {
      if (prevSa) process.env.PLAY_INTEGRITY_SA_JSON = prevSa; else delete process.env.PLAY_INTEGRITY_SA_JSON;
      if (prevPkg) process.env.ANDROID_PACKAGE_NAME = prevPkg; else delete process.env.ANDROID_PACKAGE_NAME;
      setAttestationVerifier(new Stub());
    }
  });
});
