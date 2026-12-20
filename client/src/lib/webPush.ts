import { hasRequiredFirebaseConfig, buildFirebaseConfig, buildSwRegistrationUrl } from "@/lib/webPushConfig";
import { apiRequest } from "@/lib/queryClient";
import { getNotificationSettings } from "@/lib/notificationSound";

const SW_PATH = "/firebase-messaging-sw.js";

// Process-scoped cache of the active web token so disableWebPush() can deactivate
// the exact token. disableWebPush() resets it to null; if the logged-in user changes
// within a single tab, the logout->disableWebPush->null reset keeps this honest.
let registeredToken: string | null = null;

function env(): Record<string, string | undefined> {
  // Reading import.meta.env as a whole embeds unrelated build variables.
  return {
    VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    VITE_FIREBASE_MESSAGING_SENDER_ID: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
    VITE_FIREBASE_VAPID_KEY: import.meta.env.VITE_FIREBASE_VAPID_KEY,
  };
}

/** Feature flag: all required VITE_FIREBASE_* vars present at build time. */
export function isWebPushConfigured(): boolean {
  return hasRequiredFirebaseConfig(env());
}

/** Browser actually supports background web push. */
export function isWebPushSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof window !== "undefined" &&
    "Notification" in window &&
    "PushManager" in window
  );
}

// Lazy-load firebase only when needed; reuse the singleton app on repeat calls.
async function loadMessaging(config: ReturnType<typeof buildFirebaseConfig>) {
  const appMod = await import("firebase/app");
  const msgMod = await import("firebase/messaging");
  const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(config);
  return { messaging: msgMod.getMessaging(app), getToken: msgMod.getToken, deleteToken: msgMod.deleteToken };
}

/**
 * Register a web FCM token and persist it server-side. Assumes Notification
 * permission is already 'granted' (the caller owns the prompt). No-op (returns
 * null) when the feature is unconfigured or unsupported, or on any failure.
 */
export async function enableWebPush(): Promise<string | null> {
  if (!isWebPushConfigured() || !isWebPushSupported()) return null;
  try {
    const config = buildFirebaseConfig(env());
    const vapidKey = env().VITE_FIREBASE_VAPID_KEY as string;
    const registration = await navigator.serviceWorker.register(buildSwRegistrationUrl(SW_PATH, config));
    const { messaging, getToken } = await loadMessaging(config);
    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
    if (!token) return null;
    await apiRequest("POST", "/api/notifications/register", {
      fcmToken: token,
      platform: "web",
      deviceInfo: { os: "web", osVersion: "web" },
    });
    registeredToken = token;
    return token;
  } catch (err) {
    console.error("enableWebPush failed:", err);
    return null;
  }
}

/** Deactivate the web token server-side and delete it locally. Best-effort; never throws. */
export async function disableWebPush(): Promise<void> {
  if (!isWebPushConfigured() || !isWebPushSupported()) return;
  // Skip the firebase load entirely when there's nothing to clean up: no token was
  // registered this session AND the user never opted in. Avoids loading the firebase
  // chunk + a getToken() attempt on every logout for users who never enabled push.
  if (!registeredToken && !getNotificationSettings().pushEnabled) return;
  try {
    const config = buildFirebaseConfig(env());
    const { messaging, getToken, deleteToken } = await loadMessaging(config);
    let token = registeredToken;
    if (!token) {
      try {
        token = await getToken(messaging, { vapidKey: env().VITE_FIREBASE_VAPID_KEY as string });
      } catch {
        token = null;
      }
    }
    if (token) {
      await apiRequest("POST", "/api/notifications/unregister", { fcmToken: token });
    }
    await deleteToken(messaging).catch(() => {});
    registeredToken = null;
  } catch (err) {
    console.error("disableWebPush failed:", err);
  }
}
