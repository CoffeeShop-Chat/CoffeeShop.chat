# Product and Usage Analytics

GeoWhisper uses Google Analytics 4 (GA4) for product and usage analytics. All tracking is
client-side, deferred for performance, and deliberately free of personally identifiable
information (PII).

---

## GA4 Setup

### Measurement ID

The GA4 Measurement ID is injected at build time via the environment variable
`VITE_GA4_MEASUREMENT_ID` (example value: `G-XXXXXXXXXX`). Never hardcode this value in
source; always set it in the deployment environment before running `npm run build`.

### Build-time Injection

`vite.config.ts` contains a custom `html-transform` plugin that replaces the
`%VITE_GA4_MEASUREMENT_ID%` placeholder in `client/index.html` with the value of the env
var during the Vite build:

```ts
// vite.config.ts
{
  name: 'html-transform',
  transformIndexHtml(html: string) {
    return html.replace(
      '%VITE_GA4_MEASUREMENT_ID%',
      process.env.VITE_GA4_MEASUREMENT_ID ?? ''
    );
  },
}
```

The placeholder `%VITE_GA4_MEASUREMENT_ID%` appears verbatim in `client/index.html`; the
substitution happens at build time (not at runtime), so the compiled `dist/public/index.html`
carries the final ID.

If `VITE_GA4_MEASUREMENT_ID` is not set (or does not start with `G-`), the analytics loader
silently skips initialization and all `window.gtag` calls become no-ops via the
`isGA4Available()` guard in `client/src/lib/analytics.ts`.

---

## Consent

Since 2026-12-26 nothing is loaded from Google until the visitor chooses **Allow**
(`client/src/lib/analyticsConsent.ts`, `client/src/components/AnalyticsConsent.tsx`). The answer is
kept in `localStorage` under `analytics-consent` (`yes` / `no`); no answer counts as no. It can be
changed on `/privacy` and in Profile → Settings. Turning it off sets Google's `ga-disable-<id>`
switch, stops every event from `analytics.ts` and deletes the `_ga` cookies, which are also deleted
on load for anyone who has not said yes (they may date from before we asked). The page has no
`preconnect` or `dns-prefetch` to Google for the same reason. Expect far lower numbers than before:
only people who agree are counted. Pinned by `tests/unit/analyticsConsent.test.ts`.

The question is not shown while a chat is open (`useHoldAnalyticsQuestion` in `ChatWindow.tsx`),
where it would cover the message field.

The mobile app has no Google Analytics and so no prompt.

---

## Deferred / Lazy Loading

With consent given, the `<script>` block in `client/index.html` (`window.startAnalytics`) waits for
the browser `load` event before downloading `gtag.js`, so it never delays the first render:

See the loader itself in `client/index.html`; it is not repeated here, so the two cannot drift.

Key points:

- The `gtag/js` script is loaded **asynchronously** and only after `window.load`, so it
  does not compete with the React bundle or critical CSS.
- It is loaded **only on the public pages** in its list, equal to `ANALYTICS_PATHS` in
  `client/src/lib/analytics.ts`, and never on a page that carries the admin panel's meta tag.
  `/magic-link/…`, `/verify-email/…` and `/password-reset/…` hold a live token in the address and
  the admin address is private; `gtag.js` reads the address by itself, so filtering our own calls
  is not enough. Until 2026-12-26 full addresses were sent. A new public page is not counted until
  it is added to both lists. Pinned by `tests/unit/analyticsPageAddress.test.ts`.
- `page_location` (no query, no fragment) and `page_referrer` (empty when it was our own page) are
  set for every event, Google's automatic ones included.
- `send_page_view: false` suppresses the automatic page view hit; page views are sent
  explicitly via `trackPageView()` so the app has full control over timing.
- Commands sent before the download are queued, so the first page view is counted.

---

## Tracking Utilities — `client/src/lib/analytics.ts`

All tracking calls are routed through this module. Every exported function starts with an
`isGA4Available()` guard that confirms that the visitor allows analytics, that `window.gtag` is a
function and that `window.GA4_MEASUREMENT_ID` starts with `G-`. In environments without a valid ID (local
dev, CI, tests) every function is a safe no-op.

### Page Views

```ts
trackPageView(path: string)
```

Sends a `page_view` event with the origin and path only, and nothing at all for a path outside
`ANALYTICS_PATHS`.

### User Properties

```ts
setUserProperties(properties: UserProperties)
```

The web app sends exactly two user dimensions, built by `analyticsUserProperties()`
(`client/src/lib/analytics.ts`): `location` = the person's **country** (or nothing) and
`user_type` = `'anonymous'`. Age range, gender, interests, city, coordinates, usernames and
user ids are never sent — the Privacy Policy promises the country and nothing
more precise. Until 2026-12-22 age range, gender and interests were
sent too; pinned now by `tests/unit/analyticsUserProperties.test.ts`. The `sign_up` event
carries no user id either.

### Tracked Events

| Function | GA4 Event Name | Key Parameters |
|---|---|---|
| `trackUserCreated` | `sign_up` | `method: 'anonymous'`, surrogate `user_id` |
| `trackChatMessage` | `chat_message_sent` | `message_length`, `has_location` |
| `trackChatSessionStart` | `chat_session_start` | — |
| `trackFeedPostCreated` | `post_created` | `post_id`, `content_length` |
| `trackFeedPostViewed` | `post_viewed` | `post_id`, `post_type` |
| `trackOnboardingStep` | `onboarding_step` | `step`, `completed`, `interests_selected` |
| `trackOnboardingCompleted` | `onboarding_complete` | — |
| `trackEvent` | _(custom)_ | arbitrary `params` object |

### Utility Functions

- `initGA4() → boolean` — returns whether GA4 is ready; useful for debugging in the
  browser console.
- `getGA4MeasurementId() → string | undefined` — returns the active Measurement ID from
  `window.GA4_MEASUREMENT_ID`.

---

## Privacy and Anonymity Considerations

GeoWhisper is an anonymous-first app. The following design decisions protect user privacy
in the analytics layer:

- **No PII in events.** User display names, email addresses, and raw GPS coordinates are
  never passed to `window.gtag`.
- **No IDs.** No user id is forwarded, not even with `sign_up`.
- **Location is coarse.** The `location` user property, if set, is the country — never a
  city, district or latitude/longitude pair. Coordinate data is rounded to 0.001°
  (~111 m) precision at the API layer and is never surfaced client-side in analytics calls.
- **`user_type` dimension.** The `user_type` property (`'anonymous'` / `'registered'`)
  lets you segment the GA4 audience without identifying individuals.
- **Opt-out via missing env var.** If `VITE_GA4_MEASUREMENT_ID` is not set in the build
  environment, the entire analytics pipeline is disabled at the HTML level before any React
  code runs.

---

## Recommended GA4 Reports

| What to measure | GA4 path |
|---|---|
| Daily / Monthly active users | Reports → Life cycle → Retention |
| Onboarding funnel drop-off | Explore → Funnel exploration → `onboarding_step` |
| Chat engagement | Events → `chat_message_sent`, `chat_session_start` |
| Feed post creation vs. view ratio | Events → `post_created` / `post_viewed` |
| Anonymous vs. registered split | Explore → `user_type` dimension |
