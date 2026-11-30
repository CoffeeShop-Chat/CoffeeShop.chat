import { describe, it, expect } from "vitest";
import { hasRequiredFirebaseConfig, buildFirebaseConfig, buildSwRegistrationUrl } from "@/lib/webPushConfig";

const full = {
  VITE_FIREBASE_API_KEY: "k",
  VITE_FIREBASE_AUTH_DOMAIN: "d",
  VITE_FIREBASE_PROJECT_ID: "p",
  VITE_FIREBASE_STORAGE_BUCKET: "s",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "123",
  VITE_FIREBASE_APP_ID: "app",
  VITE_FIREBASE_VAPID_KEY: "vapid",
};

describe("hasRequiredFirebaseConfig", () => {
  it("true when all keys present", () => {
    expect(hasRequiredFirebaseConfig(full)).toBe(true);
  });
  it("false when a key is missing", () => {
    const { VITE_FIREBASE_VAPID_KEY, ...partial } = full;
    expect(hasRequiredFirebaseConfig(partial)).toBe(false);
  });
  it("false on an empty-string value", () => {
    expect(hasRequiredFirebaseConfig({ ...full, VITE_FIREBASE_APP_ID: "" })).toBe(false);
  });
});

describe("buildSwRegistrationUrl", () => {
  it("encodes the config into the query string and omits the VAPID key", () => {
    const url = buildSwRegistrationUrl("/firebase-messaging-sw.js", buildFirebaseConfig(full));
    expect(url.startsWith("/firebase-messaging-sw.js?")).toBe(true);
    expect(url).toContain("messagingSenderId=123");
    expect(url).toContain("projectId=p");
    expect(url).not.toContain("vapid");
  });
});

describe("buildFirebaseConfig", () => {
  it("maps env keys to the correct config fields", () => {
    const cfg = buildFirebaseConfig(full);
    expect(cfg.apiKey).toBe("k");
    expect(cfg.authDomain).toBe("d");
    expect(cfg.projectId).toBe("p");
    expect(cfg.storageBucket).toBe("s");
    expect(cfg.messagingSenderId).toBe("123");
    expect(cfg.appId).toBe("app");
  });
  it("throws when required vars are missing", () => {
    const { VITE_FIREBASE_API_KEY, ...partial } = full;
    expect(() => buildFirebaseConfig(partial)).toThrow();
  });
});
