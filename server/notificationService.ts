import admin from 'firebase-admin';
import { readFileSync } from 'fs';
import { db } from './db';
import { deviceTokens } from '../shared/schema';
import { eq, and } from 'drizzle-orm';
import { appLogger as logger } from './logger';
import { resolveFirebaseCredentials } from './firebaseCredentials';

// Initialize Firebase Admin SDK
// The service account key should be stored in environment variable or secure file
let firebaseInitialized = false;

export function initializeFirebase() {
  if (firebaseInitialized) {
    return;
  }

  try {
    const credentials = resolveFirebaseCredentials(process.env, (path) => readFileSync(path, 'utf8'));

    if (credentials.kind === 'service_account') {
      admin.initializeApp({
        // cert() accepts the key file's own snake_case fields at runtime.
        credential: admin.credential.cert(credentials.serviceAccount as admin.ServiceAccount),
        projectId: credentials.projectId,
      });
      firebaseInitialized = true;
      logger.info(
        credentials.source === 'json'
          ? 'Firebase Admin SDK initialized with the service account in FIREBASE_SERVICE_ACCOUNT_JSON'
          : 'Firebase Admin SDK initialized with service account file',
      );
    } else if (credentials.kind === 'default_credentials') {
      // Application Default Credentials (only available on Google infrastructure)
      admin.initializeApp({
        projectId: credentials.projectId,
      });
      firebaseInitialized = true;
      logger.info('Firebase Admin SDK initialized with Application Default Credentials');
    } else {
      logger.warn('Firebase credentials not configured. Push notifications will not work.');
      logger.warn('Set FIREBASE_SERVICE_ACCOUNT_JSON, FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_PROJECT_ID.');
    }
  } catch (error) {
    // Message only: an error object from here could carry key material.
    logger.error(`Failed to initialize Firebase Admin SDK: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

// Call initialization on module load
initializeFirebase();

/** The Firebase project this server sends push through, or null when push is not
 *  configured. Published as features.pushProjectId so an app can tell whether its
 *  own device tokens would work here. A project id is not a secret. */
export function getPushProjectId(): string | null {
  if (!firebaseInitialized) return null;
  try {
    const id = admin.app().options.projectId;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

export interface NotificationPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface NotificationOptions {
  type: 'message' | 'post_like' | 'post_comment' | 'new_post' | 'rating';
  priority?: 'high' | 'normal';
  sound?: string;
  badge?: number;
}

/**
 * Send push notification to a specific user
 */
export async function sendNotificationToUser(
  userId: string,
  payload: NotificationPayload,
  options: NotificationOptions
): Promise<boolean> {
  if (!firebaseInitialized) {
    logger.warn(`Skipping notification to user ${userId}: Firebase not initialized`);
    return false;
  }

  try {
    // Get all active device tokens for the user
    const tokens = await db
      .select()
      .from(deviceTokens)
      .where(
        and(
          eq(deviceTokens.userId, userId),
          eq(deviceTokens.isActive, true)
        )
      );

    if (tokens.length === 0) {
      logger.info(`No active device tokens found for user ${userId}`);
      return false;
    }

    const fcmTokens = tokens.map(t => t.fcmToken);

    // Prepare FCM message
    const message: admin.messaging.MulticastMessage = {
      notification: {
        title: payload.title,
        body: payload.body,
      },
      data: {
        type: options.type,
        ...payload.data,
      },
      android: {
        priority: options.priority || 'high',
        notification: {
          sound: options.sound || 'default',
          channelId: 'default',
        },
      },
      apns: {
        payload: {
          aps: {
            sound: options.sound || 'default',
            badge: options.badge || 0,
          },
        },
      },
      tokens: fcmTokens,
    };

    // Send multicast message
    const response = await admin.messaging().sendEachForMulticast(message);

    logger.info(
      `Sent notification to user ${userId}: ${response.successCount} success, ${response.failureCount} failure`
    );

    // A refused send switches a device off only when the refusal is about that
    // device. Any other refusal (the server's own Firebase permission, Apple's
    // key, an outage, a bad payload) says nothing about the device: switching
    // it off there let one fault in the server's setup empty the whole list
    // (production, 2026-12-24). The token itself is never logged.
    if (response.failureCount > 0) {
      const deadTokens: string[] = [];
      response.responses.forEach((resp, idx) => {
        if (resp.success) return;
        const code = resp.error?.code;
        if (isDeadTokenError(code)) {
          deadTokens.push(fcmTokens[idx]);
          logger.warn(`Push refused for user ${userId}: device no longer registered (${code})`);
        } else {
          logger.error(
            `Push refused for user ${userId}, device kept: ${code ?? 'no error code'}: ${resp.error?.message ?? ''}`
          );
        }
      });

      if (deadTokens.length > 0) {
        await deactivateTokens(deadTokens);
      }
    }

    return response.successCount > 0;
  } catch (error) {
    logger.error(`Error sending notification to user ${userId}:`, error);
    return false;
  }
}

/**
 * Send notification for new message
 */
export async function sendMessageNotification(
  receiverId: string,
  senderUsername: string,
  messageContent: string,
  senderId: string
): Promise<boolean> {
  const truncatedContent =
    messageContent.length > 50
      ? messageContent.substring(0, 50) + '...'
      : messageContent;

  return sendNotificationToUser(
    receiverId,
    {
      title: `New message from ${senderUsername}`,
      body: truncatedContent,
      data: {
        userId: senderId,
        username: senderUsername,
      },
    },
    {
      type: 'message',
      priority: 'high',
    }
  );
}

/**
 * Send notification for post like.
 *
 * Deliberately ANONYMOUS, unlike the other helpers here: the like API exposes no
 * liker list precisely so that a post's author cannot learn who liked it, and a
 * push naming the liker would hand that list straight back — the author could
 * rebuild it in full from notification history. So the liker's identity appears
 * neither in the body nor in the `data` payload, and this function is not even
 * given it. Only `postId` travels (the client needs it to open the post).
 */
export async function sendPostLikeNotification(
  postAuthorId: string,
  postId: string
): Promise<boolean> {
  return sendNotificationToUser(
    postAuthorId,
    {
      title: 'New like',
      body: 'Someone liked your post',
      data: {
        postId,
      },
    },
    {
      type: 'post_like',
      priority: 'normal',
    }
  );
}

/**
 * Send notification for post comment
 */
export async function sendPostCommentNotification(
  postAuthorId: string,
  commenterUsername: string,
  commentContent: string,
  postId: string
): Promise<boolean> {
  const truncatedComment =
    commentContent.length > 50
      ? commentContent.substring(0, 50) + '...'
      : commentContent;

  return sendNotificationToUser(
    postAuthorId,
    {
      title: `${commenterUsername} commented on your post`,
      body: truncatedComment,
      data: {
        postId,
        username: commenterUsername,
      },
    },
    {
      type: 'post_comment',
      priority: 'normal',
    }
  );
}

/**
 * Send notification for user rating
 */
export async function sendRatingNotification(
  ratedUserId: string,
  rating: number,
  raterUsername: string
): Promise<boolean> {
  const stars = '⭐'.repeat(rating);

  return sendNotificationToUser(
    ratedUserId,
    {
      title: 'New rating',
      body: `${raterUsername} rated you ${stars}`,
      data: {
        rating: rating.toString(),
        username: raterUsername,
      },
    },
    {
      type: 'rating',
      priority: 'normal',
    }
  );
}

/**
 * The two Firebase answers that mean "this device's push address is gone or
 * was never valid". Every other code is about something else.
 */
const DEAD_TOKEN_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export function isDeadTokenError(code: string | undefined): boolean {
  return code !== undefined && DEAD_TOKEN_ERRORS.has(code);
}

/**
 * Deactivate device tokens (when they're invalid or expired)
 */
async function deactivateTokens(fcmTokens: string[]): Promise<void> {
  try {
    for (const token of fcmTokens) {
      await db
        .update(deviceTokens)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(deviceTokens.fcmToken, token));
    }
    logger.info(`Deactivated ${fcmTokens.length} invalid device tokens`);
  } catch (error) {
    logger.error('Error deactivating tokens:', error);
  }
}

/**
 * Register or update a device token
 */
export async function registerDeviceToken(
  userId: string,
  fcmToken: string,
  platform: 'android' | 'ios' | 'web',
  deviceInfo?: { os: string; osVersion: string | number }
): Promise<void> {
  try {
    // Check if token already exists
    const existing = await db
      .select()
      .from(deviceTokens)
      .where(eq(deviceTokens.fcmToken, fcmToken))
      .limit(1);

    if (existing.length > 0) {
      // A token legitimately moves between users on a shared device, but a token
      // changing owner is also the shape of a push-hijack (an attacker who obtained
      // another user's FCM token re-pointing it to themselves). We can't distinguish
      // the two without device proof, so keep the reassignment but leave an audit
      // trail when the owner actually changes. (audit B8)
      if (existing[0].userId !== userId) {
        logger.warn(
          `Device token reassigned from user ${existing[0].userId} to ${userId} (audit B8)`,
        );
      }
      // Update existing token
      await db
        .update(deviceTokens)
        .set({
          userId,
          platform,
          deviceInfo,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(deviceTokens.fcmToken, fcmToken));
      logger.info(`Updated device token for user ${userId}`);
    } else {
      // Insert new token
      await db.insert(deviceTokens).values({
        userId,
        fcmToken,
        platform,
        deviceInfo,
        isActive: true,
      });
      logger.info(`Registered new device token for user ${userId}`);
    }
  } catch (error) {
    logger.error('Error registering device token:', error);
    throw error;
  }
}

/**
 * Unregister a device token (e.g., on logout)
 */
export async function unregisterDeviceToken(fcmToken: string, userId: string): Promise<void> {
  try {
    await db
      .update(deviceTokens)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(deviceTokens.fcmToken, fcmToken), eq(deviceTokens.userId, userId)));
    // Do not log the token itself — it is a per-device credential (no secrets in logs).
    logger.info('Unregistered a device token');
  } catch (error) {
    logger.error('Error unregistering device token:', error);
    throw error;
  }
}
