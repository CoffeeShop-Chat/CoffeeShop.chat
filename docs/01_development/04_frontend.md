# Frontend

The web client is a React 18 single-page application built with Vite. In development, Vite's dev server middleware is mounted directly inside the Express app (`server/vite.ts`), so both API and client are served from the same origin on port 5000. The production build lands in `dist/public/` and is served as static files by Express.

---

## Entry points

| File | Purpose |
|------|---------|
| `client/index.html` | Vite HTML template; in production the server injects a per-request CSP nonce into inline `<script>` and `<style>` tags |
| `client/src/main.tsx` | `ReactDOM.createRoot` entry point |
| `client/src/App.tsx` | Root component: wraps the tree with all providers, mounts the Wouter router |

---

## Wouter routes (`client/src/App.tsx`)

| Path | Component | Notes |
|------|-----------|-------|
| `/` | `Home` (pages/home.tsx) | Main authenticated app shell — renders tabs |
| `/terms` | `Terms` | Terms of service page |
| `/legal/archive` | `LegalArchive` | List of past versions of the Terms, Privacy Policy and Child Safety Policy (`client/public/legal/archive/index.md`). The current Terms and Privacy Policy point here |
| `/legal/archive/:name` | `LegalArchive` | One past version, rendered from `/legal/archive/<name>.md` |
| `/verify-email/:token` | `VerifyEmail` | Email verification callback |
| `/magic-link/:token` | `MagicLink` | Magic-link login callback |
| `/password-reset/:token` | `PasswordReset` | Password reset form |
| `<ADMIN_PANEL_PATH>`/login | `AdminLogin` | Admin login. The four admin routes exist only on the page served at the admin panel's address — see below |
| `<ADMIN_PANEL_PATH>`/reset-password/:token | `AdminPasswordResetForm` | Admin password reset |
| `<ADMIN_PANEL_PATH>`/reset-password | `AdminPasswordResetRequest` | Admin reset request form |
| `<ADMIN_PANEL_PATH>` | `AdminPanel` | Full admin dashboard |
| `*` | `NotFound` | 404 fallback |

All routes are declared in the `Router` component inside `App.tsx`. The admin pages and the policy pages are loaded on demand (`lazyWithReload`, with the branded loader as the placeholder), so that the first script every visitor downloads carries neither the admin panel nor the Markdown library; `tests/unit/appCodeSplit.test.ts` pins that. The policy pages (`terms.tsx`, `privacy.tsx`, `child-safety.tsx`) read their date badge from the document they show (`policyDateLabel()` in `client/src/lib/policyPages.ts`), never from a string in the page; links between the documents lead to the rendered pages (`PolicyLink`). `isPolicyPage()` lists the pages that stay readable while an account is under review or banned. GA4 page-view events are fired on route changes via `trackPageView`, for the public pages in `ANALYTICS_PATHS` only (never login-link, verification, password-reset or admin pages).

**Admin routes come from the server, not the bundle.** `<ADMIN_PANEL_PATH>` is the server's `ADMIN_PANEL_PATH` setting (default `/admin`). The client never hardcodes it: the server adds a `<meta name="admin-panel-path">` tag to the page only when the requested address is the panel's (`server/adminPanelPath.ts`, used by both the production handler in `server/index.ts` and the dev handler in `server/vite.ts`), `client/src/lib/adminPanelPath.ts#adminPanelBase()` reads it once, and `Router` registers the four admin routes only when it is present. Admin pages build their own links with `adminPanelUrl('/login')` and the like — never a literal path. `tests/unit/adminPanelPath.test.ts` pins that `App.tsx`, `shared/constants.ts` and `robots.txt` carry no admin address.

---

## Pages (`client/src/pages/`)

| File | Description |
|------|-------------|
| `home.tsx` | Main shell: conditionally renders `OnboardingFlow` or the tab-based app UI |
| `admin.tsx` | Admin dashboard panel |
| `adminLogin.tsx` | Admin login form |
| `adminPasswordResetRequest.tsx` | Admin password reset request |
| `adminPasswordResetForm.tsx` | Admin new-password form |
| `verifyEmail.tsx` | Reads the token from the URL, calls `/api/users/verify-email/:token` |
| `magicLink.tsx` | Reads the token from the URL, calls `/api/auth/magic-link/:token` |
| `passwordReset.tsx` | Password reset form; calls `/api/auth/password-reset/:token` |
| `terms.tsx` | Static terms of service |
| `legal-archive.tsx` | The archive of past policy versions: the list, or one version when the route carries a name. Shows a retry message when the file is missing (the server answers a missing file with the app's own page, which `looksLikeMarkdown()` refuses) |
| `not-found.tsx` | 404 page |

---

## Component groups (`client/src/components/`)

| Directory | Contents |
|-----------|----------|
| `auth/` | `LoginModal.tsx`, `PasswordResetModal.tsx` — email/password and magic-link login flows |
| `chat/` | `ChatTab.tsx`, `ChatWindow.tsx` — conversation list and the real-time chat view |
| `feed/` | `FeedTab.tsx`, `FeedList.tsx`, `PostItem.tsx`, `PostReportDialog.tsx` — local/global post feed |
| `comments/` | `CommentsList.tsx`, `CommentInput.tsx` — post comments |
| `admin/` | `PostReportsQueue.tsx`, `ChangePasswordModal.tsx` — admin-specific UI; spam-wave tools: `SameNetworkPanel.tsx`, `BulkBanDialog.tsx`, `BlockNetworkDialog.tsx`, `BlockedNetworks.tsx` (Users tab; helpers in `lib/abuseTools.ts`, requests in `lib/abuseToolsApi.ts`) |
| `onboarding/` | `OnboardingFlow.tsx`, `LandingPage.tsx`, `LocationPermissionModal.tsx` — first-run experience |
| `profile/` | `ProfileTab.tsx`, `LinkEmailModal.tsx` — user profile view and email linking |
| `users/` | `ActiveUsersTab.tsx` — nearby/active users list with interest-match percentages |
| `main/` | `AppHeader.tsx` — top navigation bar |
| `ui/` | shadcn/Radix primitive wrappers + custom atoms (`StampAvatar.tsx`, etc.) |
| Root components | `clickable-star-rating.tsx`, `user-report-dialog.tsx` — shared interactive components; `ErrorBoundary.tsx` — top-level backstop (mounted in `App.tsx` inside `ThemeProvider`) that catches uncaught render errors and shows a recover/reload screen; `OfflineBanner.tsx` — app-wide `navigator.onLine` heads-up |

---

## Contexts (`client/src/contexts/`)

### `UserContext.tsx`

Central auth context. Holds the authenticated `user` object, the `csrfToken` string, and methods `login`, `logout`, `refreshCsrfToken`. On every mount it calls `GET /api/users/me` to rehydrate a session from the existing httpOnly cookie, even when no user is cached in `localStorage`; this is what restores password and magic-link sign-ins on a returning device. The check is bounded to 5 seconds. The home route waits for it only when no cached user can be rendered immediately, preserving the existing stale-cache trade-off. CSRF tokens are fetched from `GET /api/csrf-token` and refreshed automatically on expiry. A session ends in one of two ways: `logout()` asks the server (`POST /api/logout`) and then forgets the session in the tab, and `forgetSession()` only forgets it, for a confirmed account deletion, where the server has already ended the session. `logout()` does nothing when the tab holds no session, and several calls at once share one request, so the 401s that arrive after a session ended cannot each send another sign-out. `forgetSession()` removes the signed-in screens synchronously before it empties the query cache and clears the address hash, so none of them fetches with a session that no longer exists. It also writes the `localStorage` key `session-ended`, which the browser's other tabs hear as a `storage` event: they share the cookie, so they forget their session too, without a request. The context is consumed throughout the app via `useUser()`.

### `WebSocketContext.tsx`

Manages the single WebSocket connection to `wss://<host>/ws`. Authentication is implicit — the browser automatically sends the `sessionToken` httpOnly cookie on the WebSocket upgrade request. Key behaviour:

- Connects when `user` is set; disconnects and cleans up when `user` is null.
- Heartbeat: sends `{ type: "ping" }` every 30 seconds; closes the connection if 3 consecutive pongs are missed.
- Reconnects with back-off (`client/src/lib/reconnectBackoff.ts`: first retry 1–5 s, then 2 s, 4 s, … capped at 60 s, ±50% jitter) and **never gives up**; it also retries at once on the browser's `online` event and when the tab becomes visible. The attempt count is a ref, not state: as state, every change re-ran the connect effect, so each failure reconnected immediately (skipping the back-off) and it gave up after ~14 s, and a successful reconnect closed its own socket (found during a production deploy, 2026-12-16; pinned by `tests/unit/webSocketReconnect.test.ts`, which renders the real provider in jsdom).
- Exposes `sendMessage(receiverId, content)`, `onMessage(cb)` (returns unsubscribe), `onMessageSent(cb)`, `isConnected`, and `connectionStatus`.

Consumed via `useWebSocket()`.

### `ThemeContext.tsx`

Light/dark mode toggle backed by `next-themes`. Consumed via the standard `useTheme()` hook.

---

## Data fetching (`client/src/lib/`)

### `queryClient.ts`

Creates the TanStack Query `QueryClient` with global defaults:

- `staleTime: Infinity` — data is never considered stale without an explicit invalidation.
- `refetchOnWindowFocus: false`, `refetchInterval: false`.
- Mutations have no automatic retry.

Also exports `apiRequest(method, url, data?)` — the central fetch wrapper. It:

1. Reads the current CSRF token from the getter for the session the endpoint belongs to: the `UserContext` getter registered via `setCsrfTokenGetter`, or — for any `/api/admin/*` URL — the admin page's getter registered via `setAdminCsrfTokenGetter`.
2. For `POST`/`PUT`/`PATCH`/`DELETE` requests (except CSRF-exempt endpoints such as `/api/users/anonymous` and `/api/auth/login`), adds `X-CSRF-Token` to the request headers. If no token is available, it attempts a refresh (with that same session's refresher) before throwing.
3. Sends all requests with `credentials: "include"` so the httpOnly session cookie is attached.
4. Detects `401` responses and calls the session-expired handler (triggers logout) — except on `/api/admin/*`, where a 401 means the *admin* session ended and must not sign the regular user out.

**Two sessions, two CSRF slots.** One browser can hold a regular user session (`sessionToken`) and an admin session (`adminSessionToken`) at once, each with its own CSRF token; the server checks an admin request against the admin's. Until 2026-12-04 both shared one slot, and the app shell's user token overwrote the admin's (a parent effect runs after the child's), so every admin save answered `403` for an admin who was also signed in as a user. Any new privileged area with its own session needs its own slot, not the shared one. Pinned by `tests/unit/queryClient.test.ts`.

**One toast store.** The app mounts a single `<Toaster>` that renders the store in `hooks/use-toast.ts`. `components/ui/use-toast.ts` must stay a re-export of it: it used to be a second copy with its own store, which made every admin-panel toast invisible. Pinned by `tests/unit/toastStore.test.ts`.

`getQueryFn` (the default query fetcher) applies the same `401` handling: `returnNull`-mode queries (optional-auth reads) resolve to `null`, while `throw`-mode queries also trigger the session-expired handler — so a background GET hitting an expired session logs the user out consistently with mutations, rather than leaving a stale half-authed state.

### `lib/apiClient.ts`

Higher-level typed API helper functions that call `apiRequest` and return typed responses. Imported by components instead of calling `apiRequest` directly.

---

## Design System

### Philosophy

The design system is named "Café Quotidien" — a warm, paper-and-espresso aesthetic that avoids generic purple-gradient UI patterns. The visual identity is grounded in muted terracotta primary tones against a warm parchment background.

> Note: The legacy root file `DESIGN_SYSTEM.md` describes a "Café Brutalist" system with terracotta/rust tokens. The actual implementation in `tailwind.config.ts` and `client/src/index.css` uses a refined palette described below. The DESIGN_SYSTEM.md document is a design-intent reference, not the canonical source of truth for implemented tokens.

### Palette (verified against `client/src/index.css`)

All colour tokens are bare HSL triplets consumed as `hsl(var(--token) / <alpha-value>)`.

**Light mode**

| Token | HSL | Role |
|-------|-----|------|
| `--background` | 40 45% 91% | Warm parchment page background |
| `--foreground` | 26 31% 10% | Near-black espresso text |
| `--card` | 41 40% 85% | Card surface, slightly darker than background |
| `--primary` | 17 56% 51% | Terracotta — primary interactive colour |
| `--primary-foreground` | 32 100% 97% | Off-white on primary backgrounds |
| `--secondary` | 26 31% 10% | Espresso — high-contrast secondary |
| `--accent` | 23 61% 86% | Pale crema accent surface |
| `--accent-foreground` | 16 59% 40% | Deep crema text on accent surfaces |
| `--muted` | 40 36% 78% | Muted sand |
| `--muted-foreground` | 28 20% 29% | Subdued text |
| `--border` / `--input` | 40 33% 73% | Warm clay borders |
| `--destructive` | 7 59% 44% | Error red |
| `--success` | 86 37% 35% | Forest green |
| `--warn` | 36 62% 48% | Amber warning |
| `--crema-deep` | 16 59% 40% | Deep crema accent |
| `--radius` | 0.75rem | Global border radius base |

**Dark mode** (`.dark` class, toggled by `ThemeContext`)

| Token | HSL | Role |
|-------|-----|------|
| `--background` | 27 27% 8% | Very dark espresso background |
| `--foreground` | 39 49% 88% | Warm cream text |
| `--card` | 26 29% 11% | Slightly lighter card surface |
| `--primary` | 18 73% 60% | Brighter terracotta in dark context |
| `--muted` | 29 30% 14% | Dark muted surface |

### Typography (verified against `tailwind.config.ts`)

```typescript
fontFamily: {
  display: ["Geist", "ui-sans-serif", "system-ui", "sans-serif"],  // Headings / display
  sans:    ["Geist", "ui-sans-serif", "system-ui", "sans-serif"], // Body / UI
  mono:    ['"JetBrains Mono"', "ui-monospace", "Menlo", "monospace"],
}
```

The type system is sans-serif throughout: both `display` (headings) and `sans` (body/UI) use **Geist** — `display` differs only by larger size/weight, not typeface. Serif (Playfair Display) was removed on 2026-06-06. The legacy `DESIGN_SYSTEM.md` specifies Fraunces + Outfit; always trust `tailwind.config.ts`.

### Custom Tailwind tokens (verified against `tailwind.config.ts`)

**Box shadows** — evoke layered paper:

```
shadow-paper-1  0 1px 0 + 0 1px 2px  (subtle lift)
shadow-paper-2  0 1px 0 + 0 4px 14px (card elevation)
shadow-paper-3  0 2px 0 + 0 12px 32px (modal elevation)
```

**Letter spacing:**

```
tracking-eyebrow  0.16em
tracking-cap      0.12em
```

**Border radius:**

```
rounded-stamp  6px
rounded-xl     18px
```

**Keyframes / animations:**

```
animate-typing   — typing-bounce dots (1.2 s, ease-in-out, infinite)
animate-shimmer  — loading skeleton shimmer (1.6 s, linear, infinite)
animate-accordion-down / up — Radix Accordion open/close (0.2 s, ease-out)
```

### shadcn/ui and Radix

Components are scaffolded with shadcn/ui (see `components.json`). All Radix UI primitives are listed in `package.json` under `@radix-ui/*`. Custom component wrappers live in `client/src/components/ui/`.

### Light / dark theming

Theme is managed by `next-themes` wrapped in `ThemeContext`. The `.dark` class is applied to the `<html>` element by `next-themes`. All colour tokens are redefined under `.dark` in `client/src/index.css`, so switching the class is sufficient to retheme the entire application without JavaScript intervention.
