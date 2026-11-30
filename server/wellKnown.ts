import type { Express } from "express";

/**
 * Android App Links (Digital Asset Links) assetlinks.json.
 *
 * Serving `/.well-known/assetlinks.json` lets Google's verifier confirm that
 * coffeeshop.chat delegates URL-handling to the mobile app, so emailed magic
 * links (`https://coffeeshop.chat/magic-link/<token>`) open the app instead of
 * the browser. Fetched anonymously by Google over https — no auth/CSRF/rate-limit.
 */

/**
 * The current Android **debug-signing** cert SHA-256 fingerprint (colon-hex,
 * uppercase). Served by default when `ANDROID_CERT_SHA256_FINGERPRINTS` is unset.
 *
 * When the founder-held **upload keystore** is created, APPEND its fingerprint via
 * the env var (comma-separated) — do NOT replace this one while debug installs
 * still exist. Play App Signing may add a further re-signing fingerprint; append
 * that too (multiple fingerprints are valid and expected).
 */
export const DEBUG_CERT_SHA256_FINGERPRINT =
  "FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C";

/** Android applicationId of the mobile app (see mobile/android/app/build.gradle). */
export const ANDROID_PACKAGE_NAME = "com.coffeeshopmobile";

/**
 * Resolve the cert fingerprints to publish: the comma-separated
 * `ANDROID_CERT_SHA256_FINGERPRINTS` env var (trimmed, empties dropped) when it
 * carries at least one entry.
 *
 * With the env var unset/empty the fallback is environment-dependent:
 *  - **Production**: an EMPTY list. Serving the debug cert here would let any
 *    debug-signed build claim the domain for App Links; instead verification
 *    simply won't succeed for anyone until the real upload/Play-signing
 *    fingerprint is configured via the env var.
 *  - **Non-production (dev/test)**: the built-in debug-cert default, so local
 *    App-Links testing still works out of the box.
 */
export function resolveCertFingerprints(raw: string | undefined): string[] {
  const parsed = (raw || "")
    .split(",")
    .map((fp) => fp.trim())
    .filter(Boolean);
  if (parsed.length > 0) return parsed;
  return process.env.NODE_ENV === "production" ? [] : [DEBUG_CERT_SHA256_FINGERPRINT];
}

/**
 * Register `GET /.well-known/assetlinks.json`. Must be registered BEFORE the
 * static/SPA catch-all (it is — this runs inside registerRoutes) so the path is
 * never swallowed by the Vite/static handler. Env is read per-request so the
 * fingerprint list can change without a rebuild.
 */
export function registerWellKnownRoutes(app: Express): void {
  app.get("/.well-known/assetlinks.json", (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.json([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: ANDROID_PACKAGE_NAME,
          sha256_cert_fingerprints: resolveCertFingerprints(
            process.env.ANDROID_CERT_SHA256_FINGERPRINTS,
          ),
        },
      },
    ]);
  });
}
