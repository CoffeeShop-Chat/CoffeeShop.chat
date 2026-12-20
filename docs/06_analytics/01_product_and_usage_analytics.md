# Product and Usage Analytics

## December 2026 web release candidate

The launch build omits the GA4 loader, resource hints and event calls. Existing measurement IDs are ignored. The server policy excludes the analytics script and collection endpoints. Verify the built files and a fresh browser session before release. Google Fonts remains a separate external service. Mobile telemetry has a separate implementation.

Keep tracking disabled until the consent flow and data collection have been reviewed. Never send full URLs, session values, account or post identifiers, precise locations or demographic properties. Use aggregate server metrics to monitor the launch.

## Archived implementation before the launch candidate

The following notes describe the previous code. They are retained for reference only.

GeoWhisper used Google Analytics 4 (GA4) for product and usage analytics. All tracking is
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

## Deferred / Lazy Loading

To avoid blocking the initial page render, the `<script>` block in `client/index.html`
waits for the browser `load` event before injecting the `gtag.js` script tag and
configuring GA4:

```html
<!-- client/index.html -->
<script>
  window.addEventListener('load', function() {
    window.GA4_MEASUREMENT_ID = '%VITE_GA4_MEASUREMENT_ID%';
    if (window.GA4_MEASUREMENT_ID && window.GA4_MEASUREMENT_ID.startsWith('G-')) {
      var script = document.createElement('script');
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + window.GA4_MEASUREMENT_ID;
      document.head.appendChild(script);
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      window.gtag = gtag;
      gtag('js', new Date());
      gtag('config', window.GA4_MEASUREMENT_ID, { send_page_view: false });
    }
  });
</script>
```

Key points:

- The `gtag/js` script is loaded **asynchronously** and only after `window.load`, so it
  does not compete with the React bundle or critical CSS.
- `send_page_view: false` suppresses the automatic page view hit; page views are sent
  explicitly via `trackPageView()` so the app has full control over timing.
- A DNS prefetch (`<link rel="dns-prefetch" href="https://www.googletagmanager.com" />`) and
  a `preconnect` are declared in `<head>` to reduce TCP/TLS overhead once the script is
  eventually fetched.

---

## Tracking Utilities — `client/src/lib/analytics.ts`

All tracking calls are routed through this module. Every exported function starts with an
`isGA4Available()` guard that confirms both that `window.gtag` is a function and that
`window.GA4_MEASUREMENT_ID` starts with `G-`. In environments without a valid ID (local
dev, CI, tests) every function is a safe no-op.

### Page Views

```ts
trackPageView(params?: PageViewParams)
```

Sends a `page_view` event. Defaults to `document.title`, `window.location.href`, and
`window.location.pathname` when `params` are omitted.

### User Properties

```ts
setUserProperties(properties: UserProperties)
```

Sets non-PII user dimensions: `interests`, `location` (city/region string, never
coordinates), `age_range`, `gender`, and `user_type` (`'anonymous'` or `'registered'`).
A `user_id` field exists in the interface but is **not** passed to `window.gtag` in
`setUserProperties`; only a surrogate `userId` is forwarded in `trackUserCreated` via the
`sign_up` event. No email addresses, real names, or precise GPS coordinates are ever sent.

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
- **Surrogate IDs only.** Where a `user_id` is forwarded (e.g., `sign_up`), it is the
  app's internal UUID, not a resolvable identity.
- **Location is coarse.** The `location` user property, if set, represents a city or
  district string — not a latitude/longitude pair. Coordinate data is rounded to 0.001°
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
