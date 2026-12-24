# Automatic sign-up pauses — design

Date: 2026-12-22
Status: approved design, not yet implemented

## Problem

A sudden wave of visitors can hurt the service in two ways that nobody is
watching for:

1. **The server gets slow or starts failing.** The per-minute `[capacity]` log
   line records this, but nothing sends an alert. The uptime probe only reports
   "down". The manual brake (`deploy/traffic/pause`) needs an operator at a
   terminal.
2. **Reports arrive faster than people can review them.** The existing mail
   warns about overdue cases, but new accounts keep arriving while the queue
   grows.

The launch capacity runbook (`docs/05_operations/08_launch_capacity.md`) already
names both as reasons to pause sign-ups. This change makes the server do it by
itself and tell the operator.

## Decisions

- When the server is slow, it emails the operator **and** pauses new sign-ups.
- When the review queue is overloaded, it pauses new sign-ups and emails.
- No new admin screen. The operator learns of a pause by email, and it lifts by
  itself. Overruling it is a server setting plus a restart.

## What a pause is

A pause is a named **hold** on the existing sign-up gate (`server/admission.ts`).
While any hold is on, the gate reports `full`, so everything that already
happens at the active-account limit happens here too:

- A visitor without a session cookie gets the waiting page (`waiting.html`,
  HTTP 503, `Retry-After: 60`).
- `POST /api/users/anonymous` answers 503 with code `SIGNUP_BUSY`.
- Signed-in users, sign-in, existing conversations and the admin panel are not
  affected.

There are two holds: `slow` and `review`. They are independent; sign-ups reopen
when neither is on and the active-account limit has room.

This is separate from the two manual controls, which it never touches: the
proxy marker file `deploy/traffic/pause`, and the admin panel's timed
"registrations" pause (`server/incident.ts`).

## Components

### 1. Holds on the gate — `server/admission.ts`

`Admission` gains:

- `hold(name)` / `release(name)`, where `name` is `'slow' | 'review'`. Both are
  idempotent and return whether the state changed.
- `snapshot()` adds `holds: string[]`, and `full` is also true whenever at least
  one hold is on — including when `SIGNUP_ACTIVE_LIMIT` is unset.
- `reserve()` returns `null` while a hold is on.

`server/routes.ts` registers the landing-page gate and the sign-up pre-check
when the limit is set **or** either automatic pause is enabled (today: only when
the limit is set). `registerRoutes` also puts the gate on `app.locals.admission`
so a test can reach it.

`GET /api/admin/capacity` and the `[capacity]` log line carry `holds` because
both already serialise the snapshot. The change is additive; `API_VERSION` does
not rise.

### 2. Slowness watcher — `server/slowHold.ts`

A pure state machine, fed once a minute with the numbers `capacityMetrics.ts`
already collects: `{ requests, failed, p95ms }`.

- A minute is **bad** when `requests >= 20` and (`p95ms > 1000` or
  `failed / requests > 0.01`). Every other minute, including a quiet one, is
  **good**.
- Not held → held after **2** bad minutes in a row.
- Held → released after **10** good minutes in a row.
- `minute(sample)` returns `'held'`, `'released'` or `null` (no change).

`monitorCapacity` (production only, as today) feeds it every minute, applies the
result to the gate and calls the notifier. `failed` keeps its present meaning
(5xx replies); deliberate `SIGNUP_BUSY` replies stay excluded from all three
numbers, so a pause cannot keep itself alive.

### 3. Review watcher — `server/reviewHold.ts`

- `reviewLoad()` runs one query over the existing `pendingCases` view of
  `moderationQueue.ts` and returns `{ pending, overdueUrgent }`: all pending
  reports, and those with priority `urgent` whose deadline is `overdue` (24 hours
  after opening).
- `shouldHold(load, maxPending)` is pure: true when `overdueUrgent > 0`, or when
  `maxPending > 0` and `pending > maxPending`.
- `checkReviewHold(admission, notify)` runs the two and applies the result.
  If the query throws, the previous state is kept and one line is logged.
- `startReviewHold(admission, notify)` runs the check at startup and every
  60 seconds (timer `unref`'d). It is not started when `NODE_ENV === 'test'`.

### 4. Notifier — `server/holdAlerts.ts`

`notifyHold(name, state, detail)` sends one plain-text message through the
existing `sendModerationEmail` (recipient `MODERATION_ALERT_EMAIL`) when a hold
starts and one when it ends. Counts only, never report content or usernames:

| Event | Subject | Body |
|---|---|---|
| slow, held | Sign-ups paused: server slow | p95 and error share of the last minute; "reopens after ten stable minutes" |
| slow, released | Sign-ups reopened: server recovered | — |
| review, held | Sign-ups paused: reports waiting | pending count, overdue urgent count; "reopens when these are reviewed" |
| review, released | Sign-ups reopened: review queue clear | — |

Every transition is also logged (`[capacity] hold slow on`). When mail is not
configured, or a send fails, the hold still applies; the failure is logged
without the message.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `SIGNUP_PAUSE_SLOW` | on | Exactly `off` disables the slowness pause. |
| `SIGNUP_PAUSE_REVIEW` | on | Exactly `off` disables the review pause. |
| `SIGNUP_PAUSE_PENDING_REPORTS` | `50` | Pending reports above which sign-ups pause. `0` turns this rule off (the overdue-urgent rule stays). Anything that is not a whole number ≥ 0 keeps the default. |

All three are read once at startup. Both pauses default to on for every
installation, including self-hosted ones.

## Known limits

- Holds live in one process's memory. A restart clears the `slow` hold; the
  `review` hold returns within a minute. A restart during a hold sends a second
  "paused" email.
- A server too overloaded to run its timer or send mail cannot pause itself.
  The external uptime probe remains the cover for "down".
- More than `SIGNUP_PAUSE_PENDING_REPORTS` reports — genuine or filed in bad
  faith — close sign-ups until the queue is worked down. Existing users are
  unaffected, and the threshold is adjustable.
- Like the active-account limit, this assumes one app process.

## Tests

- `tests/unit/admission.test.ts`: holds make `full` true with and without a
  limit, block `reserve()`, are idempotent, and clear independently.
- `tests/unit/slowHold.test.ts`: trips on the second bad minute, not the first;
  a quiet minute with failures is good; releases on the tenth good minute; a
  bad minute during recovery restarts the count.
- `tests/unit/reviewHold.test.ts`: `shouldHold` for each rule, and with the
  backlog rule off.
- `tests/integration/signupAutoPause.test.ts`: an urgent report opened more
  than 24 hours ago → after `checkReviewHold`, `POST /api/users/anonymous`
  answers 503 `SIGNUP_BUSY` and `/` serves the waiting page; marking it reviewed
  and checking again reopens both. A failing query keeps the previous state.
  The notifier is called once per transition and a throwing notifier does not
  undo the hold.

## Documentation

- `docs/05_operations/08_launch_capacity.md`: a section on automatic pauses and
  how to overrule one.
- `docs/07_business_process/01_moderation_workflow.md`: what an overdue urgent
  report now does.
- `docs/01_development/02_repo_structure.md`: the three new files.
- `CLAUDE.md` and `.env.production.example`: the three settings.

## Out of scope

- An admin-panel status line or "Resume now" button.
- Keeping holds across restarts, or sharing them between processes.
- Running more than one app process, a larger server, or a service in front of
  the server.
