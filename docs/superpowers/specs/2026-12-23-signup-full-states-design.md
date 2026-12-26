# "All tables are full" during sign-up (server + web) — design

Date: 2026-12-23
Status: approved design, not yet implemented
Visual design: `docs/design/2026-12-23-signup-full-states-claude-design-prompt.md` (approved canvas)
Scope: server and web. The Android app follows in a separate change.

## Problem

When the server refuses a sign-up because it is full, or because the visitor's network
address has used its hourly allowance, the web app shows a red "Failed to create profile"
toast and returns the visitor to the Terms step. They must agree and choose a location
again, and nothing tells them the refusal is temporary.

The open-day simulation (2,000 visitors in a minute) showed this is the common case, not an
edge: with 100 places 1,184 people filled in the whole form and were refused at the last
step; with all visitors behind 10 shared addresses, 1,750 hit the per-address limit.

## Decisions

- No queue and no held place. The page keeps the answers in memory and tries again.
- The existing Cancel on these screens is relabelled **Start over** (same behaviour).
- The network-limit screen uses the shorter wording (below).
- Automatic retries run only while the tab is visible.

## Server

### `GET /api/signup/status`

Public, no session, behind the existing `apiLimiter`. `Cache-Control: no-store`.

```json
{ "full": true }
```

`full` is `admission.snapshot().full`: true at the active-account limit or while an automatic
pause (`slow`, `review`) holds. It never carries a count or a reason. It does not know about
the proxy's manual pause file; a sign-up refused by the proxy still answers `SIGNUP_BUSY`,
so the hold screen behaves the same.

### A code on the per-address refusal

`createUserLimiter` (`server/security.ts`) answers 429 with a JSON body instead of plain
text:

```json
{ "code": "SIGNUP_NETWORK_LIMIT", "message": "Too many accounts created from this IP, please try again later." }
```

The message text is unchanged, so clients that show `message` behave as before. The
per-browser allowance (`signupClientLimiter`, 5 an hour) is not changed and keeps its plain
message. Both additions are additive; `API_VERSION` does not rise.

## Web

### What counts as which refusal

`client/src/lib/signupHold.ts` (pure):

- `refusalKind(error)` → `'full'` for an `ApiError` with status 503 and code `SIGNUP_BUSY`;
  `'network'` for status 429 and code `SIGNUP_NETWORK_LIMIT`; otherwise `null`.
- `ApiError` gains an optional `retryAfterSeconds`, read from the `Retry-After` header.
- `formatCountdown(seconds)` → `0:42`.
- `choiceLabel(payload)` → which location option the visitor picked, for the "kept" row:
  coordinates → `Allow location`; a country or city → `Pick a city`; neither →
  `Anywhere on earth`.

### The hold screen — `client/src/components/onboarding/SignupHold.tsx`

Shown by `home.tsx` in place of the onboarding flow while a refusal of either kind stands.
It is the Location step's frame (`step 02 / 02`, eyebrow, heading, intro, privacy line) with
the three options replaced by the visitor's choice collapsed into one row stamped `kept`,
and a panel:

| | Full | Network limit |
|---|---|---|
| Eyebrow | `tables full` | `busy network` |
| Heading | All tables are full | Your network is full for this hour |
| Body | We've kept your details. A seat usually opens within a couple of minutes, and we'll try again for you. | This network address has reached this hour's limit. Your details are kept. Switch between Wi-Fi and mobile data, or come back within the hour. |
| Status | `Trying again in 0:42` over a progress track; `Looking for a seat…` while a try is in flight; `Still full. Tried 3 times so far.` after a repeat refusal | none |
| Primary | Try now (busy while in flight) | Try again |
| Secondary | I already have an account | I already have an account |

Under the panel: **Start over** (clears the answers, returns to the first page).
"I already have an account" opens the existing `LoginModal`.

### Retry behaviour — in `home.tsx`

- A refusal stores the exact request payload in state (memory only) with the kind, the
  number of tries so far, and the countdown (from `retryAfterSeconds`, default 60).
- Full: the countdown ticks once a second. At zero, or on "Try now", the same payload is
  sent again. While the tab is hidden the countdown is paused, so no retry is sent from a
  background tab; it carries on when the tab is visible again.
- Network limit: no countdown; "Try again" sends the same payload.
- The answer to a retry decides the next state: success → the app; full → the count rises
  and the countdown restarts; network limit → that screen; a taken username → the existing
  dialog; anything else → the existing toast, and the visitor returns to the onboarding flow.
- While a retry is in flight the hold screen stays (the branded full-page loader is only for
  the first attempt).

A full-house retry is refused before the server counts it against either allowance, so
automatic retries cannot use them up.

### Early notice — `TablesFullNotice`

`client/src/lib/signupHold.ts` adds `fetchSignupFull()` (never rejects; any failure is
`false`) and `client/src/hooks/useSignupFull.ts` polls it every 30 seconds while mounted
and the tab is visible, starting at once.

The notice — *All tables are full right now. Carry on — we'll seat you as soon as one
opens.* — is one row in the accent colours with `role="status"`. It appears:

- on the profile page, directly above the 18+ checkbox;
- on the Terms and Location steps, under the intro paragraph.

It never blocks anything and disappears when the server is no longer full.

## Android (second change, same day)

Same three states and wording on the app's sign-up screens, following the approved canvas:

- `mobile/src/utils/apiError.ts`: the API client now throws `ApiError` (`status`, `code`,
  `retryAfterSeconds`) with the same `"<status>: <message>"` text, so existing string checks
  still work. `mobile/src/utils/signupHold.ts` mirrors the web helpers.
- `LocationScreen`: on a refusal of either kind the selector and "Start brewing" are replaced
  by `SignupHoldPanel` (choice stamped KEPT, countdown + retry, "I already have an account"
  → Login). One request at a time; the in-flight flag lives in the hold state.
- `TablesFullNotice` (+ `useSignupFull`, `signupStatusApi`): on Profile above the 18+ box, on
  Terms and Location under the subtitle. Plain fetch to the active server, no credentials;
  an older server without the endpoint reads as "not full".
- Countdown and polling run only while the app is in the foreground (`useAppActive`).
- A server that sends its per-address limit without a code keeps the existing alert.
- No "Start over": the app's Location screen has no Cancel; system back still returns to Terms.

## Not changed

- The standalone waiting page, the proxy pause, the limits themselves.
- Sign-in, the invite step, the username-taken dialog, the join-refused messages.
- Installed Android versions up to 1.6 (they keep showing the server's message).

## Tests

- `tests/integration/signupAutoPause.test.ts`: `GET /api/signup/status` is `{full:false}`,
  then `{full:true}` under a hold and at the limit, with `no-store`; no session needed.
- `tests/integration/signupNetworkLimit.test.ts`: the per-address 429 carries the code and
  the unchanged message.
- `tests/unit/signupHold.test.ts`: `refusalKind`, `formatCountdown`, `choiceLabel`,
  `fetchSignupFull` failing closed to `false`.
- `tests/unit/signupHoldScreen.test.ts` (jsdom): `Home` shows the full screen after a
  `SIGNUP_BUSY` refusal with the choice kept; the countdown reaching zero retries with the
  same payload; a second refusal shows the tries count; success enters the app; a
  network-limit refusal shows the shorter wording with no countdown; Start over returns to
  the first page.
- `tests/unit/tablesFullNotice.test.ts` (jsdom): the hook shows and hides the notice as the
  status changes and stays hidden when the request fails.

## Documentation

- `docs/01_development/06_api_and_websocket.md`: the new endpoint and the new code.
- `docs/05_operations/08_launch_capacity.md`: what a refused visitor now sees.
- `docs/01_development/02_repo_structure.md`: the new files.
- `docs/design/2026-12-23-signup-full-states-claude-design-prompt.md`: status line (web
  implemented, wording decisions).
