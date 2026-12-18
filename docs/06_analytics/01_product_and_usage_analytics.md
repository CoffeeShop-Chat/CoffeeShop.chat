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

## Deferred / Lazy Loading

To avoid blocking the initial page render, the `<script>` block in `client/index.html`
sets up the GA4 command queue straight away but waits for the browser `load` event before
injecting the `gtag.js` script tag:

```html
<!-- client/index.html -->
<script>
  window.GA4_MEASUREMENT_ID = '%VITE_GA4_MEASUREMENT_ID%';
  if (window.GA4_MEASUREMENT_ID && window.GA4_MEASUREMENT_ID.startsWith('G-')) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag(){ window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', window.GA4_MEASUREMENT_ID, { send_page_view: false });
    window.addEventListener('load', function() {
      var script = document.createElement('script');
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + window.GA4_MEASUREMENT_ID;
      document.head.appendChild(script);
    });
  }
</script>
```

Key points:

- The `gtag/js` script is loaded **asynchronously** and only after `window.load`, so it
  does not compete with the React bundle or critical CSS.
- The queue (`window.dataLayer` / `window.gtag`) exists from the start. Until 2026-12-18
  it was created on `load` too, so the first `page_view` (sent by the router as soon as
  React mounts, normally before `load`) was dropped — and with it the landing URL's
  `utm_*` tags, which GA4 uses to credit a session to an ad.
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
| `trackEvent('generate_lead', …)` (from `InviteCard`) | `generate_lead` | `method: 'invite_request'`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` of the ad that brought the visit (if any) |

### Utility Functions

- `initGA4() → boolean` — returns whether GA4 is ready; useful for debugging in the
  browser console.
- `getGA4MeasurementId() → string | undefined` — returns the active Measurement ID from
  `window.GA4_MEASUREMENT_ID`.

---

## Ad Measurement (Meta Pixel)

Added 2026-12-18 to compare ad creatives by the invite requests they bring.

- **Attribution capture** — `client/src/lib/adAttribution.ts#captureAdAttribution()` runs in
  `client/src/main.tsx` before the first render and keeps the landing URL's `utm_source`,
  `utm_medium`, `utm_campaign` and `utm_content` in `sessionStorage` (`csc_ad_attribution`),
  plus whether the visit came from a Meta ad (`fbclid`, or `utm_source` of facebook / fb /
  instagram / ig / meta). Values must be short tags (`[a-z0-9._-]{1,64}`, lowercased);
  anything else is dropped. Nothing is sent to our server.
- **Lead event** — on a successful `POST /api/invite/request`, `InviteCard` sends GA4
  `generate_lead` with those tags, and a Meta `Lead`. The endpoint's reply is identical
  whether or not a row was written (anti-enumeration), so a repeat request from one email
  is counted again.
- **Meta Pixel** — `client/src/lib/metaPixel.ts`, enabled by the build-time
  `VITE_META_PIXEL_ID`. Loaded only from `LandingPage` (logged-out), and only when the visit
  came from a Meta ad, so organic and signed-in visitors never load Meta's script. It sends
  `PageView` and `Lead` only; no advanced matching (no email or phone), and
  `autoConfig` is off so Meta does not collect clicks or page metadata on its own.
  CSP allows `https://connect.facebook.net` (script, connect) and `https://www.facebook.com`
  (connect) in `server/app.ts`.
- **Privacy policy first.** `client/public/PRIVACY.md` says the service uses no cross-site
  advertising trackers. The Meta Pixel is one, so that text must be changed before
  `VITE_META_PIXEL_ID` is set in production. Without the Pixel, GA4's `generate_lead` by
  `utm_content` is still enough to compare creatives.
- Ad links should carry the tags, e.g.
  `https://coffeeshop.chat/?utm_source=facebook&utm_medium=paid&utm_campaign=<name>&utm_content=<creative>`.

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
