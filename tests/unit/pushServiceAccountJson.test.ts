import { describe, it, expect, vi } from "vitest";

// initializeFirebase() runs when notificationService is imported; vi.hoisted runs
// before that import. The key below is made up and firebase-admin is replaced,
// so nothing reaches Firebase.
const ACCOUNT = vi.hoisted(() => {
  const account = {
    type: "service_account",
    project_id: "demo-push-project",
    client_email: "firebase-adminsdk@demo-push-project.iam.gserviceaccount.com",
    private_key: "first line\nNOT-A-REAL-KEY\nlast line\n",
  };
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify(account);
  delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  delete process.env.FIREBASE_PROJECT_ID;
  return account;
});

const firebase = vi.hoisted(() => ({
  initializeApp: vi.fn(),
  cert: vi.fn((account: unknown) => ({ certFor: account })),
}));
vi.mock("firebase-admin", () => ({
  default: {
    initializeApp: firebase.initializeApp,
    credential: { cert: firebase.cert },
    app: () => ({ options: firebase.initializeApp.mock.calls[0]?.[0] ?? {} }),
  },
}));

import { getPushProjectId } from "../../server/notificationService";

describe("push with FIREBASE_SERVICE_ACCOUNT_JSON", () => {
  it("initialises Firebase with the key from the environment, with no key file", () => {
    expect(firebase.cert).toHaveBeenCalledWith(ACCOUNT);
    expect(firebase.initializeApp).toHaveBeenCalledWith({
      credential: { certFor: ACCOUNT },
      projectId: "demo-push-project",
    });
  });

  it("reports the project through getPushProjectId, as GET /api/server-info shows it", () => {
    expect(getPushProjectId()).toBe("demo-push-project");
  });
});
