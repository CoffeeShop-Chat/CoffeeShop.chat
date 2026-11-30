# A2 — Minimal Web Push — Design Spec

**Date:** 2026-06-11
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (single founder)
**Depends on:** Launch free-Pro window (PR #45, merged) and Hetzner host (PR #44, merged) are unrelated; this is independent.

---

## 1. Goal & Context

The web app can notify a user **only while a tab is open** — `WebSocketContext.tsx` shows a
foreground `Notification` when a message arrives over the live socket. When the tab is
**closed or backgrounded**, the user gets nothing. A2 closes that gap with **true web push**:
delivery when the web app is not running.

This is the "A2" item from the web launch pre-flight checklist. The founder chose to **build
minimal web push pre-launch** (over deferring it).

### What already exists (do not rebuild)
- **Permission flow:** a notification toggle in Settings (`client/src/components/profile/ProfileTab.tsx`)
  already calls `requestBrowserNotificationPermission()` and persists a `pushEnabled` preference.
- **Foreground notifications:** `client/src/contexts/WebSocketContext.tsx` calls
  `showBrowserNotification()` on a new message while the tab is open.
- **Server send path:** `server/notificationService.ts#sendNotificationToUser` **multicasts FCM to
  ALL active `deviceTokens`** regardless of platform. Triggers (message, post like/comment, rating,
  duel) are already wired and platform-agnostic.
- **Mobile** registers FCM tokens via the same `POST /api/notifications/register` with
  `platform: Platform.OS` (`mobile/src/contexts/NotificationContext.tsx`).

### What is missing (the actual A2 work)
1. No **service worker** to receive push when the tab is closed.
2. No **Firebase JS SDK** on the client (only `firebase-admin` server-side) to mint an FCM **web** token.
3. `POST /api/notifications/register` **rejects** any platform other than `'android'`/`'ios'`.
4. No **unregister** route to deactivate a token on opt-out/logout.

### Success criteria
- A web user who opts in receives a push notification for a new message **when the tab is closed**.
- Opt-in reuses the existing Settings toggle; **no new UI** is introduced.
- The feature is **off** unless Firebase web config + VAPID key are present (fail-safe).
- No regression to mobile push or to the existing foreground (open-tab) notifications.
- No duplicate notification when the tab is open.

---

## 2. Approach: Reuse FCM (web token = third platform value)

The server already speaks FCM and multicasts to every active token. So web push needs **no change
to the send path** — only a way to **mint and register a web FCM token**, and to accept `'web'` at
the register endpoint. A user signed in on phone + laptop is then notified on both, automatically.

### Alternatives considered (rejected)
| Option | Why not |
|---|---|
| Raw Web Push API + VAPID (no Firebase) | Would fork the server send path (FCM for mobile, raw WebPush for web) — two delivery systems, two payload formats. Reusing FCM keeps one backbone. |
| New "soft pre-prompt" opt-in card | A permission toggle already exists in Settings; a new card is new UI → Café Quotidien → a Claude Design dependency. Deferred (YAGNI) — revisit post-launch if opt-in is low. |
| Foreground `onMessage` handler | `WebSocketContext` already covers the open-tab case; adding FCM foreground delivery would double-notify. Skipped deliberately. |

---

## 3. Components

### 3.1 Client — new

**`client/public/firebase-messaging-sw.js`** (service worker)
- Imports the Firebase compat messaging SDK (`importScripts`), calls `initializeApp(config)`,
  registers an `onBackgroundMessage` handler that shows the notification.
- **Config source:** read from the service worker's **own registration URL query string**, not
  hardcoded. The committed file contains **no project-specific values**; all Firebase config lives
  in `VITE_FIREBASE_*` env. (Firebase web config is public — it ships in the client bundle anyway —
  but a single env-driven source keeps the feature cleanly toggleable.)
- Click handler: focus/open the app (basic; deep-linking is out of scope).

**`client/src/lib/webPush.ts`** (thin, testable orchestration)
- `isWebPushConfigured()` — true iff all required `VITE_FIREBASE_*` (incl. `VITE_FIREBASE_VAPID_KEY`)
  are present. Everything below no-ops when false.
- `enableWebPush()` — **lazy-imports** `firebase/app` + `firebase/messaging` (so the SDK is not in the
  initial bundle), registers the SW with the config-bearing query string, calls
  `getToken({ vapidKey, serviceWorkerRegistration })`, then `POST /api/notifications/register`
  `{ fcmToken, platform: 'web', deviceInfo }`. Assumes permission is already `granted` (the caller owns
  the permission prompt). Returns the token or `null`.
- `disableWebPush()` — if a web token is known, `POST /api/notifications/unregister { fcmToken }` and
  delete the SDK token (`deleteToken`). Best-effort, never throws.
- Guard rails: requires `'serviceWorker' in navigator` and `'Notification' in window`; any failure
  logs and returns `null` (fail-safe).

### 3.2 Client — wire into existing code (no new UI)

- **`ProfileTab.tsx` toggle** — on enable (after permission is granted) also `await enableWebPush()`;
  on disable `await disableWebPush()`. The toggle's subtitle copy is updated to reflect that it now
  covers closed-tab delivery.
- **App load (`UserContext` or a small effect)** — if `Notification.permission === 'granted'` and
  `pushEnabled`, call `enableWebPush()` to refresh/re-register a possibly-rotated token (idempotent;
  `fcmToken` is unique → upsert).
- **`UserContext.logout()`** — call `disableWebPush()` **before** `POST /api/logout` (the unregister
  route is auth+CSRF-gated, so it must run while the session is still valid).

### 3.3 Server — minimal

- **`/api/notifications/register`** (`server/routes.ts`) — accept `'web'` in the platform check
  (`platform !== 'android' && platform !== 'ios' && platform !== 'web'`).
- **`registerDeviceToken`** (`server/notificationService.ts`) — widen the `platform` parameter type to
  `'android' | 'ios' | 'web'`. (Stored as varchar; no schema/migration change.)
- **New `POST /api/notifications/unregister`** — auth + CSRF + rate-limited; body `{ fcmToken }`;
  delegates to the existing `unregisterDeviceToken(fcmToken)` (sets `isActive=false`). Designed
  **platform-agnostic** so mobile can adopt the same endpoint for logout cleanup later (see §7).

No change to `sendNotificationToUser`, the triggers, or `shared/schema.ts`.

---

## 4. Data Flow & Lifecycle

- **Opt-in:** Settings toggle on → existing permission prompt → `granted` → `enableWebPush()` mints +
  registers the web token. Idempotent on repeat.
- **Token refresh:** on app load (permission granted + `pushEnabled`), re-register to catch rotated
  tokens; idempotent via the unique `fcmToken`.
- **Delivery (closed tab):** a server trigger → `sendNotificationToUser` multicast → FCM → the web SW's
  `onBackgroundMessage` shows the notification.
- **Delivery (open tab):** unchanged — `WebSocketContext` shows it; FCM foreground is **not** handled,
  so no double-notify.
- **Opt-out:** toggle off → `disableWebPush()` deactivates the token.
- **Logout:** `disableWebPush()` runs before `/api/logout`, so a shared/public machine stops receiving
  the previous user's pushes.
- **Dead tokens:** already pruned — a failed multicast send deactivates the offending tokens
  (`deactivateTokens`, existing behavior).

---

## 5. Configuration / Feature Flag

Off unless **all** of these are set (client build-time env, `VITE_`-prefixed so Vite exposes them):

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_VAPID_KEY`

When absent, `isWebPushConfigured()` is false and the toggle behaves exactly as today (foreground-only).
The server side needs **no new credential** — the existing `firebase-admin` setup already sends to web
tokens.

### External prerequisite (founder, one-time) — launch gate
In the **existing** Firebase project: add a **Web app** (General → Your apps → Web) to obtain the six
config values, and generate a **Web Push certificate** (Cloud Messaging → Web Push certificates →
Generate key pair) for the VAPID key. Set the 7 `VITE_FIREBASE_*` vars in `.env` (dev) and
`.env.production` (Hetzner box). `messagingSenderId` matches the existing mobile sender ID; `appId` is
new and web-specific. These values are public-safe but stay in env (never committed).

---

## 6. Testing

- **Server unit/integration:** `/api/notifications/register` accepts `'web'` and stores it; rejects an
  unknown platform with `400`. `/api/notifications/unregister` deactivates the token, is auth+CSRF-gated
  (rejects unauthenticated / missing-CSRF), and is a no-op for an unknown token.
- **Client unit:** `webPush.ts` pure/guarded logic — `isWebPushConfigured()` truth table, no-op behavior
  when config is absent, register/unregister payload shape (FCM SDK + SW mocked).
- **Manual on-device check (documented):** real service-worker background delivery cannot run in jsdom —
  a short manual checklist (opt in → close tab → trigger a message → see the OS notification) is added to
  the docs.

---

## 7. Mobile Alignment (forward-compatibility)

- **Same backbone:** web is just a third `platform` value on the same table, endpoint, and multicast send
  — **no mobile code change**. A user on phone + web is notified on both.
- **Shared Firebase project:** the Web app is added to the existing project; the server's single
  `firebase-admin` credential already serves all platforms.
- **`/unregister` is a shared primitive:** mobile currently does **not** deactivate its token on logout
  (`mobile/src/contexts/UserContext.tsx` calls `/api/logout` only), so a logged-out device keeps
  receiving pushes until a send fails. A2's platform-agnostic unregister route is exactly what mobile
  needs; adopting it on mobile logout is a **documented follow-up** (out of A2 scope, zero server change).
- **Per-device muting** (e.g. "notify my phone, not my laptop") is **not** built (YAGNI); the `platform`
  column already supports adding it later.
- **Intentional divergence:** foreground handling stays platform-specific (web → WebSocket;
  mobile → its own `NotificationContext` handler). Not a conflict.

---

## 8. Out of Scope (YAGNI)

- Soft pre-prompt / nudge UI (revisit post-launch if opt-in is low — would route to Claude Design).
- Notification deep-linking / rich actions / images.
- Per-category or per-device notification preferences.
- Fixing mobile's logout token leak (documented as a follow-up; A2 provides the endpoint).
- FCM foreground (`onMessage`) handling on web.

---

## 9. Documentation to Update on Implementation

- `docs/01_development/06_api_and_websocket.md` — new `POST /api/notifications/unregister`; `'web'`
  accepted by `/register`.
- `.env.example` and `.env.production.example` — the 7 `VITE_FIREBASE_*` vars + the "off when unset" note.
- `CLAUDE.md` — web push env vars + the manual on-device verification pointer.
- `docs/00_overview/04_roadmap.md` — flip the A2 web-push checklist item.
- A short **manual on-device verification** checklist (web push) in the appropriate dev/ops doc.

---

## 10. Open Assumptions (confirmed with founder)

- Opt-in reuses the existing Settings toggle; no new opt-in UI now. ✅
- The service worker reads public Firebase config from its registration query string (not hardcoded). ✅
- The founder will register a Web app + VAPID key in the existing Firebase project before launch
  (delivery gate, not a code gate). ✅
