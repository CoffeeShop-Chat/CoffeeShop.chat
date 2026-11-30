import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { deviceTokens } from "@shared/schema";
import { createAuthedUser } from "../helpers/auth";
// Safe as a static import: `vi.hoisted` (below) is hoisted above every import, so
// FIREBASE_PROJECT_ID is already set — and firebase-admin already mocked — by the
// time this module is evaluated.
import { sendPostLikeNotification } from "../../server/notificationService";

// The like push, at the FCM boundary.
//
// `postLikes.test.ts` mocks `sendPostLikeNotification` at the module edge, so it
// can prove the route calls the notifier but not what the notifier would actually
// send. This file goes one layer deeper: it mocks `firebase-admin` itself and
// asserts on the exact multicast message that would leave the process.
//
// What it is protecting: the like API deliberately exposes no liker list, because
// a post's author must not be able to learn who liked their post. A push saying
// "<username> liked your post" hands that list straight back — the author could
// reconstruct it in full from notification history. The push must therefore be
// anonymous, in the body AND in the data payload.

const { sendEachForMulticast } = vi.hoisted(() => {
  // `initializeFirebase()` runs on import of notificationService and only flips
  // `firebaseInitialized` when a project id is present — without this, every send
  // short-circuits to `false` and nothing reaches the (mocked) SDK.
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
  sendEachForMulticast.mockResolvedValue({
    successCount: 1,
    failureCount: 0,
    responses: [{ success: true }],
  });
});

async function authorWithDevice(username: string) {
  const author = await createAuthedUser({ username });
  await db.insert(deviceTokens).values({
    userId: author.id,
    fcmToken: `fcm-${author.id}`,
    platform: "android",
    isActive: true,
  });
  return author;
}

/** The MulticastMessage the service handed to FCM. */
const sentMessage = () => sendEachForMulticast.mock.calls[0][0];

describe("sendPostLikeNotification — the push the author actually receives", () => {
  it("says 'Someone liked your post' and names nobody", async () => {
    const author = await authorWithDevice("pln_author");

    const ok = await sendPostLikeNotification(author.id, "post-abc");

    expect(ok).toBe(true);
    expect(sendEachForMulticast).toHaveBeenCalledTimes(1);
    expect(sentMessage().notification).toEqual({
      title: "New like",
      body: "Someone liked your post",
    });
  });

  it("carries postId and nothing else in its data payload — no username, no user id", async () => {
    const author = await authorWithDevice("pln_data_author");

    await sendPostLikeNotification(author.id, "post-xyz");

    const { data } = sentMessage();
    // `type` is added by sendNotificationToUser; `postId` is all the client needs
    // to open the post. A `username` key here is what the review found and killed.
    expect(data).toEqual({ type: "post_like", postId: "post-xyz" });
    expect(data).not.toHaveProperty("username");
    expect(data).not.toHaveProperty("userId");
  });

  it("does not leak the liker anywhere in the message, even when they are known to the caller", async () => {
    const author = await authorWithDevice("pln_leak_author");
    const liker = await createAuthedUser({ username: "pln_the_liker" });

    // The signature itself is the guarantee: the liker cannot be passed in.
    await sendPostLikeNotification(author.id, "post-123");

    const serialized = JSON.stringify(sentMessage());
    expect(serialized).not.toContain(liker.username);
    expect(serialized).not.toContain(liker.id);
    expect(serialized).toContain("Someone liked your post");
  });
});
