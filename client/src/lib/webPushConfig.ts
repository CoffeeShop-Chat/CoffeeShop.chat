// Pure, browser-free helpers for web-push configuration. No firebase or DOM
// imports here so this stays unit-testable in the node test environment.

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

const REQUIRED_KEYS = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID",
  "VITE_FIREBASE_VAPID_KEY",
] as const;

/** True only when every required VITE_FIREBASE_* var is a non-empty string. */
export function hasRequiredFirebaseConfig(env: Record<string, string | undefined>): boolean {
  return REQUIRED_KEYS.every((k) => typeof env[k] === "string" && (env[k] as string).length > 0);
}

/** The public Firebase web config (no VAPID key — passed separately to getToken).
 * Precondition: call only when hasRequiredFirebaseConfig(env) is true; throws otherwise. */
export function buildFirebaseConfig(env: Record<string, string | undefined>): FirebaseWebConfig {
  if (!hasRequiredFirebaseConfig(env)) {
    throw new Error("buildFirebaseConfig called without all required VITE_FIREBASE_* vars");
  }
  return {
    apiKey: env.VITE_FIREBASE_API_KEY ?? "",
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: env.VITE_FIREBASE_PROJECT_ID ?? "",
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET ?? "",
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? "",
    appId: env.VITE_FIREBASE_APP_ID ?? "",
  };
}

/** SW registration URL carrying the public config in its query string. */
export function buildSwRegistrationUrl(swPath: string, config: FirebaseWebConfig): string {
  const params = new URLSearchParams(config as unknown as Record<string, string>);
  return `${swPath}?${params.toString()}`;
}
