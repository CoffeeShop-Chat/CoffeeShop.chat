import { describe, it, expect, vi } from "vitest";

// initializeFirebase() runs when notificationService is imported, and only marks
// Firebase as ready when a project id is present. vi.hoisted runs before that import.
vi.hoisted(() => {
  process.env.FIREBASE_PROJECT_ID = "demo-push-project";
  delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
});

// A test must never reach Firebase.
vi.mock("firebase-admin", () => ({
  default: {
    initializeApp: vi.fn(),
    credential: { cert: vi.fn() },
    app: () => ({ options: { projectId: "demo-push-project" } }),
  },
}));

import { getPushProjectId } from "../../server/notificationService";

describe("getPushProjectId", () => {
  it("reports the Firebase project this server sends push through", () => {
    expect(getPushProjectId()).toBe("demo-push-project");
  });
});
