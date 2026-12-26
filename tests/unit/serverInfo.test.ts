import { describe, it, expect, afterEach } from "vitest";
import { API_VERSION } from "@shared/constants";
import { serverIdentitySchema } from "@shared/schema";
import { buildServerInfo, EMPTY_IDENTITY, OFFICIAL_SOURCE_URL, sourceCodeUrl } from "../../server/serverInfo";
import {
  isAttestationConfigured,
  setAttestationVerifier,
  StubAttestationVerifier,
  CompositeAttestationVerifier,
} from "../../server/attestation";
import { VOICE_NOTES_AVAILABLE, hasVoiceAccess } from "../../server/entitlements";

describe("API_VERSION", () => {
  it("is 1: the first formal version of the interface", () => {
    expect(API_VERSION).toBe(1);
  });
});

describe("serverIdentitySchema", () => {
  it("defaults every field to null", () => {
    expect(serverIdentitySchema.parse({})).toEqual(EMPTY_IDENTITY);
    expect(EMPTY_IDENTITY).toEqual({ name: null, operatorName: null, operatorContact: null });
  });
  it("trims, and stores an empty or blank value as null", () => {
    expect(serverIdentitySchema.parse({ name: "  Riverside Café  ", operatorName: "", operatorContact: "   " })).toEqual({
      name: "Riverside Café",
      operatorName: null,
      operatorContact: null,
    });
  });
  it("enforces the length limits after trimming (60 / 80 / 200)", () => {
    expect(serverIdentitySchema.safeParse({ name: "x".repeat(60) }).success).toBe(true);
    expect(serverIdentitySchema.safeParse({ name: ` ${"x".repeat(60)} ` }).success).toBe(true);
    expect(serverIdentitySchema.safeParse({ name: "x".repeat(61) }).success).toBe(false);
    expect(serverIdentitySchema.safeParse({ operatorName: "x".repeat(81) }).success).toBe(false);
    expect(serverIdentitySchema.safeParse({ operatorContact: "x".repeat(201) }).success).toBe(false);
  });
  it("rejects anything that is not text", () => {
    expect(serverIdentitySchema.safeParse({ name: 5 }).success).toBe(false);
    expect(serverIdentitySchema.safeParse(null).success).toBe(false);
  });
});

describe("buildServerInfo", () => {
  const base = {
    host: "chat.example.org",
    identity: EMPTY_IDENTITY,
    join: { rule: "open" as const, venueName: null, radiusMeters: null },
    pushProjectId: null,
    beanEarning: false,
    voiceNotes: false,
    sourceUrl: OFFICIAL_SOURCE_URL,
  };

  it("with no identity the name is the host and the operator is unknown", () => {
    expect(buildServerInfo(base)).toEqual({
      software: "coffeeshop",
      apiVersion: API_VERSION,
      name: "chat.example.org",
      operator: { name: null, contact: null },
      join: { rule: "open", venueName: null, radiusMeters: null },
      features: { pushProjectId: null, beanEarning: false, voiceNotes: false },
      links: { terms: "/TOS.md", privacy: "/PRIVACY.md", childSafety: "/CHILD-SAFETY.md", source: OFFICIAL_SOURCE_URL },
    });
  });

  it("says so when the server publishes no source link", () => {
    expect(buildServerInfo({ ...base, sourceUrl: null }).links.source).toBeNull();
  });

  it("uses the stored name and operator when there are any", () => {
    const info = buildServerInfo({
      ...base,
      identity: { name: "Riverside Café", operatorName: "Riverside Café Ltd", operatorContact: "hello@example.org" },
    });
    expect(info.name).toBe("Riverside Café");
    expect(info.operator).toEqual({ name: "Riverside Café Ltd", contact: "hello@example.org" });
  });

  it("passes the joining rule and the feature flags through", () => {
    const info = buildServerInfo({
      ...base,
      join: { rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 },
      pushProjectId: "demo-push-project",
      beanEarning: true,
      voiceNotes: true,
    });
    expect(info.join).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
    expect(info.features).toEqual({ pushProjectId: "demo-push-project", beanEarning: true, voiceNotes: true });
  });
});

describe("isAttestationConfigured", () => {
  afterEach(() => setAttestationVerifier(new StubAttestationVerifier()));

  it("is false while the built-in stub is in place", () => {
    setAttestationVerifier(new StubAttestationVerifier());
    expect(isAttestationConfigured()).toBe(false);
  });
  it("is true once a real verifier is installed", () => {
    setAttestationVerifier(new CompositeAttestationVerifier({ android: { verify: async () => true } }));
    expect(isAttestationConfigured()).toBe(true);
  });
});

describe("VOICE_NOTES_AVAILABLE", () => {
  it("is the one switch behind hasVoiceAccess (Phase 1: off)", () => {
    expect(VOICE_NOTES_AVAILABLE).toBe(false);
    expect(hasVoiceAccess({ id: "u1" })).toBe(VOICE_NOTES_AVAILABLE);
  });
});

// The code is AGPL: people using a server over the network are to be offered
// its source. Each server says where its own source is; a modified server must
// point at its own code, not at ours.
describe("sourceCodeUrl", () => {
  it("is the official repository when nothing is set", () => {
    expect(sourceCodeUrl(undefined)).toBe(OFFICIAL_SOURCE_URL);
    expect(sourceCodeUrl("")).toBe(OFFICIAL_SOURCE_URL);
    expect(sourceCodeUrl("   ")).toBe(OFFICIAL_SOURCE_URL);
    expect(OFFICIAL_SOURCE_URL).toMatch(/^https:\/\/github\.com\//);
  });

  it("is the operator's own address when one is set", () => {
    expect(sourceCodeUrl("https://git.example.org/cafe/server")).toBe("https://git.example.org/cafe/server");
    expect(sourceCodeUrl("  https://git.example.org/cafe/server  ")).toBe("https://git.example.org/cafe/server");
  });

  it("is nothing when the operator says none", () => {
    expect(sourceCodeUrl("none")).toBeNull();
    expect(sourceCodeUrl("NONE")).toBeNull();
  });

  it("is nothing, never a guess, for an address that could mislead", () => {
    for (const bad of [
      "http://git.example.org/x",
      "javascript:alert(1)",
      "https://user:pass@git.example.org/x",
      "https://localhost/x",
      "git.example.org/x",
      "https://",
      `https://git.example.org/${"a".repeat(300)}`,
    ]) {
      expect(sourceCodeUrl(bad)).toBeNull();
    }
  });
});

