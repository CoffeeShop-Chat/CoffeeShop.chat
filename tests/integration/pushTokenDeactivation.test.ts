import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { resetDb, db } from "../helpers/testDb";
import { deviceTokens } from "@shared/schema";
import { createAuthedUser } from "../helpers/auth";
// Safe as a static import: `vi.hoisted` runs before every import (see
// postLikeNotification.test.ts for the same arrangement).
import { sendMessageNotification } from "../../server/notificationService";

// A failed send must switch a device off only when the failure says something
// about THAT device. Found on production (2026-12-24): the server's Firebase
// account lacked the permission to send, Firebase refused every message, and
// each refusal deactivated the recipient's only device — so a fault in the
// server's own setup quietly emptied the list of devices it could ever push to.

const { sendEachForMulticast } = vi.hoisted(() => {
  process.env.FIREBASE_PROJECT_ID = "test-project";
  return { sendEachForMulticast: vi.fn() };
});

vi.mock("firebase-admin", () => ({
  default: {
    initializeApp: vi.fn(),
    credential: { cert: vi.fn() },
    messaging: () => ({ sendEachForMulticast }),
  },
}));

beforeEach(async () => {
  await resetDb();
  sendEachForMulticast.mockReset();
});

async function userWithDevice() {
  const user = await createAuthedUser();
  await db.insert(deviceTokens).values({
    userId: user.id, fcmToken: `fcm-${user.id}`, platform: "android", isActive: true,
  });
  return user;
}

const refuse = (code: string, message: string) => sendEachForMulticast.mockResolvedValue({
  successCount: 0, failureCount: 1, responses: [{ success: false, error: { code, message } }],
});

const deviceIsActive = async (userId: string) =>
  (await db.select().from(deviceTokens).where(eq(deviceTokens.userId, userId)))[0].isActive;

describe("a push that Firebase refuses", () => {
  it.each([
    ["messaging/registration-token-not-registered", "Requested entity was not found."],
    ["messaging/invalid-registration-token", "The registration token is not a valid FCM registration token"],
  ])("switches the device off when the device itself is the problem (%s)", async (code, message) => {
    const user = await userWithDevice();
    refuse(code, message);

    expect(await sendMessageNotification(user.id, "sender", "hello", "sender-id")).toBe(false);
    expect(await deviceIsActive(user.id)).toBe(false);
  });

  it.each([
    ["messaging/mismatched-credential", "Permission 'cloudmessaging.messages.create' denied on resource"],
    ["messaging/authentication-error", "An error occurred when trying to authenticate to the FCM servers."],
    ["messaging/server-unavailable", "The server could not process the request in time."],
    ["messaging/internal-error", "An internal error has occurred."],
    ["messaging/message-rate-exceeded", "Sending limit exceeded for the message target."],
    ["messaging/invalid-argument", "Invalid JSON payload received."],
    ["messaging/third-party-auth-error", "Auth error from APNS or Web Push Service"],
  ])("keeps the device when the fault is the server's or Firebase's (%s)", async (code, message) => {
    const user = await userWithDevice();
    refuse(code, message);

    expect(await sendMessageNotification(user.id, "sender", "hello", "sender-id")).toBe(false);
    expect(await deviceIsActive(user.id)).toBe(true);
  });

  it("keeps the device when the refusal carries no code at all", async () => {
    const user = await userWithDevice();
    sendEachForMulticast.mockResolvedValue({
      successCount: 0, failureCount: 1, responses: [{ success: false }],
    });

    await sendMessageNotification(user.id, "sender", "hello", "sender-id");
    expect(await deviceIsActive(user.id)).toBe(true);
  });
});
