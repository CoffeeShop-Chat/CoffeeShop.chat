# Choose a Server (Mobile) — Design Spec

**Date:** 2026-12-01
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Builds on:** `2026-12-01-joining-rules-design.md` (its `server_settings` table and
`/api/join/policy`). Build that first.
**Screens:** design canvas "Choose a server — mobile screens", first row (1–5):
https://claude.ai/artifact/7WGrk4CqkADvayW1VPLY6k

---

## 1. Goal & Context

The founder wants the app to keep working after he stops maintaining it. Open-sourcing the code
(AGPL, 2026-11-29) lets anyone run a server, but the mobile app has `https://coffeeshop.chat`
fixed in its code, so today a second server is useless without publishing a second app.

This spec lets the official app talk to any compatible server, chosen by the user. It is the
first of three longevity steps; the other two (an identity that lives on the device, and servers
passing messages to each other) are separate, later specs.

The web app needs no change: it already talks to whatever address it was loaded from.

Founder decisions (2026-12-01):

| Question | Decision |
|---|---|
| Where the choice happens | **In the app, by the user**, from the welcome screen |
| Accounts | **One server at a time**; each server keeps its own sign-in on the device |
| Finding a server | **Type the address, or tap a share link**; no directory |
| Push notifications and Bean earning elsewhere | **Not available; say so plainly** |

## 2. Server: "about this server"

**`GET /api/server-info`** — public, no auth, cacheable for 5 minutes:

```ts
{
  software: 'coffeeshop',
  apiVersion: 1,
  name: string,                       // e.g. "Riverside Café"
  operator: { name: string | null, contact: string | null },
  join: { rule, venueName, radiusMeters },   // same shape as GET /api/join/policy
  features: {
    pushProjectId: string | null,     // Firebase project id, or null when push is not configured
    beanEarning: boolean,             // true only when an attestation verifier is configured
    voiceNotes: boolean
  },
  links: { terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md' }
}
```

- `name`, `operator.name`, `operator.contact` come from a `server_settings` row with key
  `'identity'`, editable in a small "Server" block at the top of the admin panel's Joining tab
  (three text fields in the same style as the venue fields; not drawn on the canvas).
  With no row: `name` is the request's host name and the operator fields are null.
- `apiVersion` is a constant in `shared/constants.ts`. It rises only when a change would break an
  older app. This is the first formal version number the interface has had.
- `software` lets the app tell a CoffeeShop server from any other website.

The CORS and CSRF behaviour of the existing API is unchanged. Native apps send no `Origin`
header, which the server already accepts.

## 3. Mobile

### 3.1 `mobile/src/services/serverStore.ts` (new — the one place that knows the address)

- `DEFAULT_SERVER` — `https://coffeeshop.chat` in release builds; the existing
  `config/devServer.ts` logic in dev builds. A fork changes this one constant to ship its own
  default.
- `getActiveServer()` / `setActiveServer(url)` — the current server, persisted in AsyncStorage
  under `@active_server`. Loaded once at start-up before the first request; `App.tsx` waits for
  it.
- `knownServers()` — servers this device has used, with their last known name, so switching back
  is one tap.
- `normalizeServerAddress(input)` — pure, unit-tested. Accepts `chat.example.org`,
  `https://chat.example.org/`, or a share link; returns `https://host[:port]` or an error.
  **`http://` is rejected in release builds**; dev builds allow it for the emulator host.
- `fetchServerInfo(url)` — calls `/api/server-info` with a 10-second timeout and validates the
  answer. Outcomes: `ok`, `not_a_server`, `too_new` (`apiVersion` greater than this app
  supports), `unreachable`.

### 3.2 Everything that used the fixed address reads the store

| File | Change |
|---|---|
| `services/apiClient.ts` | `baseUrl` becomes a getter on the store; `API_BASE_URL` export removed |
| `contexts/WebSocketContext.tsx` | builds `wss://<host>/ws` from the store; reconnects on a switch |
| `services/tosApi.ts`, `utils/avatarUrl.ts` | read the store |
| `screens/onboarding/TermsOfServiceScreen.tsx` | links point at the active server |
| `utils/parseDeepLink.ts` | accepts verification links for the active server's host too |

### 3.3 Sign-in data is kept per server

Today the app stores one CSRF token (Keychain service `csrf_token`), one cached user
(AsyncStorage `user`), and clears **all** cookies on logout.

- Keys gain the server's host: `csrf_token:<host>`, `user:<host>`.
- Logout clears cookies for the active server only (`CookieManager.clearByName` per cookie on
  that URL), never `clearAll`.
- **Migration on first run of the new version:** existing un-suffixed values are moved to the
  `coffeeshop.chat` keys, so nobody is logged out by the update.
- Session cookies are already scoped per host by the cookie store, so a request to one server
  can never carry another server's cookie. A Jest test pins this.

### 3.4 Screens (canvas 1–5)

- **Welcome (`OnboardingScreen`)** — one line under the card: the current server and "Use a
  different server".
- **Choose a server (new)** — address field with a fixed `https://` prefix, "Check server",
  "Stay on coffeeshop.chat". Inline errors under the field; the "server too new" case uses
  `WarnCallout`.
- **Confirm the server (new)** — name, address, operator, contact, joining rule; a fixed warning
  that the server is run by someone else; what works and what does not; "Continue to their
  Terms".
- **Settings** — a Server section: current server and "Switch server", which opens Choose a
  server with the known servers listed above the field.

Switching while signed in keeps the old server's session on the device, closes the live
connection, clears in-memory state (user, chats, notifications), and restarts navigation at the
target server's welcome screen, or straight into the app if a session for it exists.

### 3.5 Share link

`coffeeshop://server/<host>` — the `coffeeshop://` scheme is already registered. Opening it
shows Choose a server with the address filled in; it never switches without the confirmation
screen. A custom scheme is used on purpose: an `https://coffeeshop.chat/...` link would stop
working the day that domain does.

### 3.6 What differs on a server that is not the default

- **Push:** the app registers its device token only when the server's `features.pushProjectId`
  equals the Firebase project id the app was built with. Otherwise it registers nothing and Settings shows "Push
  notifications are not available on this server".
- **Bean earning:** no attestation headers are sent when `features.beanEarning` is false; the
  duel screens already cope with earning being off.
- **Emailed login links** open that server's website, not the app. Password login in the app
  works.
- **Terms:** if the server's `/TOS.md` cannot be loaded, sign-up stops with an error. The
  built-in summary is CoffeeShop.chat's and is shown only for the default server.
- **18+ confirmation** stays in the app for every server.

## 4. Safety and store-review notes

- The confirmation screen is the user's informed choice: it names the operator and states that
  CoffeeShop.chat cannot see or act on anything there.
- Reports, blocks and moderation on another server go to that server's operator. The app's
  report flow needs no change; it already talks to the active server.
- Risk: Google Play expects apps with user content to be moderated. Apps that connect to a
  server the user chooses are established on the store, but a reviewer may ask. The answer is
  the confirmation screen, the per-server Terms, and that the default server is moderated.
- The app never sends one server's session, CSRF token, device token or cached profile to
  another server.

## 5. Self-hosting guide

`docs/03_hosting/08_run_your_own_server.md`: the existing Docker stack on your own domain; the
settings that matter (`ALLOWED_ORIGINS`, `CANONICAL_HOST`, `APP_URL`, `FROM_EMAIL`); setting the
server name, contact and joining rule in the admin panel; your own Terms, Privacy Policy and
Child Safety Policy in `client/public/`; what the official app will and will not do on your
server; trivia questions are not included in the repository. `README.md` links to it.

## 6. Testing

- Unit (Jest): `normalizeServerAddress` (plain host, scheme, trailing slash, port, share link,
  `http://` rejected, junk rejected); `fetchServerInfo` outcomes; per-server key names; the
  first-run migration.
- Integration (Vitest): `/api/server-info` shape, the fallback identity, `beanEarning` and
  `pushProjectId` reflecting configuration.
- Mobile Jest: Choose and Confirm screens in each state; a switch clears in-memory state and
  keeps the other server's stored session; logout does not touch another server's cookies.
- Manual on the emulator (check the installed app version and `devServer.ts` first): default
  server unchanged after updating from the current build without being logged out; switch to a
  local server and back; share link; too-new and unreachable servers.

## 7. Documentation

`docs/01_development/06_api_and_websocket.md` (`/api/server-info`, `apiVersion` policy),
`docs/01_development/05_mobile_app.md`, `docs/03_hosting/` (new guide),
`docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`, `mobile/README.md`,
`README.md`, and `CLAUDE.md` (`serverStore` as the single source for the address; the per-server
storage keys).

## 8. Out of Scope

- A directory or list of servers.
- Being signed in to several servers at once.
- Push notifications or Bean earning on other servers.
- Opening other servers' emailed login links in the app.
- Moving an account from one server to another (the device-held identity is the next spec).
- Any change to the web app.
