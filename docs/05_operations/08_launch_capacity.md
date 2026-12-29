# Launch capacity and signup controls

## Before announcing

Use this procedure for one Node process behind Caddy. Set the admission limit based on a sustained run on equivalent hardware. The local timings below are an engineering check. They do not establish a safe limit for a shared VPS.

- Deploy the app, Caddy configuration and both new read-only mounts from `docker-compose.prod.yml` together. Recreate Caddy on first deployment so it sees the mounts. Keep the prior image and proxy configuration for rollback. A Caddy restart can interrupt sockets.
- Confirm that a recent encrypted off-site backup restores into an isolated database. Record restoration time, verify PostGIS and compare representative counts. Do not reset existing accounts.
- Rehearse registration, existing login, chat delivery, moderation, signup pause, recovery and rollback. Check the production joining rule at `/api/join/policy`. Test at least one shared network in addition to the distinct-address load fixture.
- Watch the first announcement before posting on a second channel. Keep an operator available for reports during both waves.

The Caddy container needs the proxy configuration, marker directory and waiting page on the host even when the app image is prebuilt. Check their types before starting the stack. Compose refuses to create missing mount sources.

```sh
test -f deploy/Caddyfile && test -d deploy/traffic && test -f client/public/waiting.html
```

## Pause signups immediately

From the deployed checkout on the host, create a marker file in the directory mounted into Caddy. No app or proxy restart is needed.

```sh
touch deploy/traffic/pause
```

Check the homepage in a private window. A request without a session cookie should return HTTP 503 with the waiting page, `Retry-After: 60` and `Cache-Control: no-store`. Signup requests, including from already open pages and mobile, should receive 503 and code `SIGNUP_BUSY`. The marker persists through restarts. Keep this directory out of automated checkout cleanup.

While the marker is there, `GET /api/health` stays green and `GET /api/signup/status` still reports room: the pause lives in the proxy and the app cannot see it (by design, see the comment at that route). A monitor that watches only those two addresses will not show the pause, so watch the homepage as well: it answers 503 for as long as the marker exists.

After the service has recovered, remove only the marker you created.

```sh
rm -f deploy/traffic/pause
```

Verify the homepage again. Removing the marker leaves the automatic limit and joining policy in effect. If Caddy has an older configuration or lacks the mounts, use the Joining tab to require a code and check the public policy response.

The waiting page is a retry screen. It does not hold a place or automatically resubmit signup data. Returning visitors can reach login. A cookie is only a hint for rendering the homepage. Account creation remains gated independently. Neither control disconnects customers or throttles existing polling, and neither can absorb an arbitrary volume of incoming connections.

## Automatic admission

Set `SIGNUP_ACTIVE_LIMIT` to a positive integer in the app environment and recreate the app. An empty or omitted value disables automatic signup pauses. Invalid nonempty values prevent startup. Start conservatively on untested hardware, for example at 250, and raise the limit only after measuring. This is separate from the per-address sign-up rate limit and the joining rule.

The app counts distinct authenticated WebSocket accounts plus accounts that signed up or used the main session middleware in the previous two minutes. It reserves capacity while account creation is in progress. When full it returns the same waiting page and refuses all new signups, including invite codes. Activity expires automatically. A restart clears the in-memory window. Existing users can still log in and make the count exceed the configured limit.

A signed-in admin can inspect `GET /api/admin/capacity`. The response includes `limit`, `connected`, `active`, `pending` and `full`. With the limit disabled, `active` counts connected accounts only. This snapshot covers the app process. The separate Caddy marker is checked at the proxy.

### What a refused visitor sees

Someone who arrives while the service is full gets the waiting page. Someone who was already filling in the sign-up form gets a one-line notice within 30 seconds ("All tables are full right now. Carry on…"), and if they submit while it is still full the web app keeps their answers and shows "All tables are full" with a 60-second countdown. It then sends the same request again by itself, only while the tab is visible, until a place opens. A full-house retry is refused before the server counts it against either sign-up allowance.

A visitor whose network address has used its hourly allowance (`SIGNUP_LIMIT_PER_HOUR`, common behind mobile carriers) sees "Your network is full for this hour" with a manual retry instead. If that screen is frequent during a launch, raise the allowance.

The Android app shows the same three states on its sign-up screens from the version after 1.6 (`mobile/src/components/SignupHoldPanel.tsx`, `TablesFullNotice.tsx`); retries and the status check run only while the app is in the foreground. Installed versions up to 1.6 show the server's message in an alert.

## Automatic pauses

The app also closes new signups by itself in two situations. Both use the same gate as the limit above, so visitors see the same waiting page and `SIGNUP_BUSY` reply, and signed-in users are not affected. They work with or without `SIGNUP_ACTIVE_LIMIT`.

| Pause | Starts | Ends |
| --- | --- | --- |
| `slow` | Two minutes in a row with API p95 above 1,000 ms or more than 1% of replies failing (5xx). A minute with fewer than 20 requests never counts as bad. | Ten minutes in a row that are not bad. |
| `review` | Any urgent report is past its 24-hour deadline, or more than `SIGNUP_PAUSE_PENDING_REPORTS` reports (default 50) are pending. Checked every minute. | Neither is true any more. |

With moderation mail configured (`MODERATION_ALERT_EMAIL`, `RESEND_API_KEY`, `FROM_EMAIL`), the operator gets one message when a pause starts and one when it ends, with counts only. Without mail the pauses still apply. `GET /api/admin/capacity` and the `[capacity]` log line list the active ones under `holds`, and each change logs `[capacity] hold <name> on|off`.

To overrule a pause, set `SIGNUP_PAUSE_SLOW=off` or `SIGNUP_PAUSE_REVIEW=off` in the app environment and recreate the app. Set `SIGNUP_PAUSE_PENDING_REPORTS=0` to keep only the overdue-urgent rule. Reviewing the overdue reports is the intended way to end a `review` pause.

Limits: the pauses live in one process's memory. A restart clears `slow`; `review` returns within a minute, with a second email. A process too overloaded to run its timer cannot pause itself, so keep the external uptime probe. The slowness watcher runs only in production. These pauses never create or remove the Caddy marker and never change the admin panel's timed registration pause.

## Manual city limits

In **Admin → Joining → Manual city access**, select a country and city, enter a limit and choose **Save limit**. A blank value allows unlimited visits. Zero pauses new visits. A positive whole number caps concurrent manual visits. Start without individual limits until demand is known. Check the limits after a restart. Do not rely on per-city limits to enforce an overall user count.

The panel refreshes every 15 seconds and includes configured cities, cities with activity and the selected city. Active counts accounts, pending counts reservations in flight, and refused counts rejected requests since restart. A retry or a background refresh can count as another refusal. GPS and Anywhere accounts use no city places. New accounts of all types remain subject to the global signup rule.

A selected city and country always use the catalogue coordinates, including when a legacy mobile client sends coordinates with them. A city change reserves the destination before saving. If it is full the account keeps the previous city. Login and direct messages stay available. Local discovery, local feeds, matching and creating location-bearing posts require a place. A full city returns HTTP 429 with code CITY_FULL and a suggested 60-second retry. Existing visits survive a reduced limit. Switching to GPS or Anywhere, logout and deletion release a place. Recent visits get a two-minute grace period, and an open authenticated socket keeps its place.

Settings are stored in server_settings. Reservations and counters live in one process, like signup admission. Restarting clears them. Returning visitors reclaim places as they reconnect or use local features. Multiple application processes would require shared reservations before these numbers could be enforced across hosts. The admin API uses GET and PUT at /api/admin/city-capacity. PUT requires admin CSRF, the exact catalogue city and country and a limit from 0 to 1,000,000 or null.

### Mixed-city rehearsal

On an isolated, empty coffee_fixture database, migrate first and apply scripts/loadtest/seed.sql followed by scripts/loadtest/mixed-cities.sql before starting the app. Never seed a live database. The mixed fixture sets temporary manual limits of 250 Dhaka, 150 Chattogram and 100 Sylhet. Run a single application process with open test registration and SIGNUP_ACTIVE_LIMIT=1100 for this measurement only. The beta template uses 250. The synthetic generator connects directly to a loopback port and uses separate fixture addresses.

```sh
K6_NO_USAGE_REPORT=true BASE_URL=http://127.0.0.1:6055 FRESH=1 MIXED_CITIES=1 STAGES=1000 HOLD=300s \
  k6 run --out csv=times.csv.gz scripts/loadtest/web-client.js
python3 -I scripts/loadtest/analyze.py times.csv.gz 1000 300 --check
```

Check the initial 30 seconds separately from the five-minute hold. Inspect per-minute API p95, peak queue depth, successful signups by mode and city, failed HTTP requests, WebSocket authentication, chat sends and nonempty discovery and feed samples. The clients use fixed simulated coordinates. The scenario does not cover native GPS accuracy, real carrier networks, TLS, rendered browser load or moderation throughput.

## Discovery under load

The production process shares a one-second snapshot of at most 4,000 recently active, visible accounts. It contains candidate IDs, registration flags, location fields, activity times and interests. Each request applies the city and GPS limits separately, computes snapped distances and ranks candidates. It reads the viewer's ignore relationships and fetches current profiles before sending a page. Recent activity and newly created accounts can take up to a second to enter the ranking. The process invalidates its snapshot on changes to visibility, location and edited interests.

When either source might be missing candidates, the request uses the original indexed SQL query. The same applies to district discovery. A geographically dispersed audience can trigger many of these extra queries. Measure with a representative city mix.

To disable sharing, set `DISCOVERY_WINDOW_ENABLED=false` in the app environment and recreate the app. This also clears the in-process admission counter and interrupts sockets. If traffic is high, pause signups at Caddy before recreating the app and let existing connections recover before resuming. The database pool size is unchanged.

## Monitor and respond

```sh
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f app | grep -F '[capacity]'
```

Once per minute with API activity, the process logs counts, request p95 in milliseconds, event-loop delay p95 in milliseconds, and the largest pool queue sampled when responses finished. `failed` counts 5xx responses, `limited` counts 429s and `busy` counts deliberate signup deferrals separately. Requests answered entirely by Caddy do not reach these counters. Check the waiting page separately. Check outbound bandwidth, retransmissions, memory and CPU steal time on the shared host. Use an external uptime probe as well. The logs alone do not send alerts. The [automatic pauses](#automatic-pauses) email the operator when the first two triggers below last two minutes.

Proposed pause triggers are API p95 above one second or a 5xx rate above 1% for two consecutive minutes, persistent pool waits, broken chat delivery or a moderation backlog that cannot be reviewed in time. Pause promotion and new signups. Check critical routes directly. Allow at least ten stable minutes before resuming in stages. Consider rollback for a release regression. A bigger pool can increase contention. Check Node load, event-loop latency, database load and slow queries before changing it.

## Local measurements on 20 December 2026

These figures come from one Mac running the app, the database and the load generator together. They show how the code behaves under load, not what a particular server can carry. A production server sets its own `SIGNUP_LIMIT_PER_HOUR` and `SIGNUP_ACTIVE_LIMIT`, and the limits used in these runs are the ones named in each paragraph, not necessarily the defaults.

The initial CPU profile spent substantial time decoding repeated database rows during discovery. The new query ranks a smaller set of fields and loads complete profiles only for the requested page. The feed selects the latest matching posts before joining authors. Each HTML shell is parsed once per process with a fresh nonce inserted per request. Message submission benefited from freeing the shared Node event loop. Its delivery semantics did not change.

Two isolated 1,000-user runs used the same 30-second ramp, two-minute hold and current web polling intervals. The HTTP p95 was 9,467 ms on the earlier build and 9 ms after the query changes. Discovery went from 12,812 to 11 ms, feed from 4,564 to 7 ms and message submission from 10,377 to 6 ms. Both completed 500 message submissions during the hold with no HTTP failures. The initial run was overloaded, so the ratio is not a per-query speedup.

The stepped run used existing accounts. Each row covers a two-minute hold and excludes the preceding 30-second ramp. All durations are milliseconds.

| Users | HTTP requests | HTTP p95 | HTTP p99 | Discovery p95 | Feed p95 | Send p95 | HTTP failures |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 500 | 5,758 | 8 | 10 | 10 | 7 | 7 | 0 |
| 750 | 9,048 | 11 | 28 | 15 | 11 | 5 | 0 |
| 1,000 | 11,910 | 9 | 16 | 14 | 8 | 8 | 0 |

Including ramps, the stepped test recorded 35,811 HTTP requests, 1,426 successful message submissions and no HTTP or WebSocket errors. All 708 sampled response checks passed.

### Fresh signups and 30-minute hold

The 30-second ramp created 1,000 accounts on distinct simulated addresses in one city. The database count matched. Signup p95 was 6.87 ms. The test maintained 1,000 virtual users for 30 minutes, reconnecting about every two minutes. The hold recorded 172,589 HTTP requests with p95 of 9 ms and p99 of 14 ms. Discovery p95 was 13 ms, feed and message submission both 9 ms, conversations 5 ms.

Including ramp-up and ramp-down, k6 recorded 179,968 HTTP requests with p95 of 9.26 ms, zero HTTP failures and 7,466 successful message submissions. All 19,693 checks passed, including authentication in 14,007 completed socket sessions and nonempty discovery and feed samples. There were no socket errors across 15,002 opens. Incomplete sessions at ramp-down have no final authentication check. A successful submission does not prove recipient delivery for every message.

The first 30 one-minute snapshots each showed 1,000 connected accounts. Peak sampled database waiters reached one. Sampling the Node process every ten seconds from minute three gave a median CPU reading of 21.8% and a peak observed resident size of 399 MiB. These readings exclude PostgreSQL, the proxy and k6. The sustained run preceded a refactor separating the signup precheck from the rate limiters. The overflow drill and regression suite exercised the updated signup handler. Repeat the sustained run on the merged release image.

### First visits and overflow

A separate arrival test through local Caddy delivered the HTML and both initial hashed assets (JavaScript and CSS) for 1,001 visits over 30 seconds. The three-file transfer p95 was 23 ms. All 3,003 requests succeeded with zero dropped visits. k6 received 224 MB in total, about 60 Mbit/s on average. Check sustained and burst egress on the target host. This excludes fonts, images, deferred chunks, API requests, TLS, rendering and external network delays. A more concentrated burst will need more bandwidth.

In a separate admission drill, 1,000 attempts from 100 simulated networks at a limit of 250 produced 250 accounts and 750 intentional 503 responses. New registrations resumed after two minutes of inactivity. A message sent over HTTP reached the intended WebSocket recipient while the Caddy marker was present, and another arrived while the automatic limit was full. The signups in this drill went straight to the local app to simulate the address distribution. Chat, landing and manual pause checks passed through Caddy.

The test setup used one local production-mode Node 25.2.1 process with PostgreSQL 17 and PostGIS, k6 2.4.0 on the same Mac, 5,000 seeded accounts, 20,000 posts and roughly 50,000 initial messages. Some build, regression and separate proxy tests overlapped on the same machine. The measured intervals include reconnects and exclude page asset downloads. Repeat on the intended runtime and hardware before sizing the service.

## Repeatable rehearsal

Use an isolated checkout without production credentials and a disposable database seeded as in the [original load test](07_load_test_2026-12-16.md). Use a recent k6 with `k6/websockets`. Keep the server and load generator on loopback. The seeded accounts have predictable tokens. Never expose them publicly. Run `npm run build` first. Use a new database for each cold run to avoid username collisions or retained rate limits. For the fresh run use open registration in the disposable instance, refresh user activity and allow at least the target number of accounts. The test needs no real email or push provider.

In one terminal, after seeding the disposable database, start the test server. The 1,100 limit leaves room for the rehearsal. It is not a suggested production setting.

```sh
LOADTEST_DATABASE_URL=postgresql://localhost/geowhisper_loadtest \
  SIGNUP_ACTIVE_LIMIT=1100 SIGNUP_LIMIT_PER_HOUR=25 INVITE_GATE_ENABLED=false \
  scripts/loadtest/run-server.sh
```

Run the clients in another terminal. Check the server log for successful startup first. Refresh the seed accounts' activity before each run.

```sh
export BASE_URL=http://127.0.0.1:5055
k6 run scripts/loadtest/landing-page.js
STAGES=500,750,1000 HOLD=120s scripts/loadtest/run-k6.sh /tmp/coffee-test steps
python3 -I scripts/loadtest/analyze.py /tmp/coffee-test/steps.csv.gz 500,750,1000 120 --check

FRESH=1 STAGES=1000 HOLD=30m scripts/loadtest/run-k6.sh /tmp/coffee-test fresh
python3 -I scripts/loadtest/analyze.py /tmp/coffee-test/fresh.csv.gz 1000 1800 --check

# Separate local Caddy routing check, requires Caddy 2 and Python 3
scripts/loadtest/check-waiting-page.sh
```

The analyzer reports hold windows only. With `--check`, each hold must meet the HTTP goals of p95 below 1,000 ms and failures below 1%. It also checks that k6 sampled the requested virtual user count in at least 95% of hold seconds. A fast opening stage can hide a slow final stage in the overall k6 summary. Review the k6 summary and ramp separately for signup failures. A successful rehearsal needs expected nonempty responses, successful WebSocket authentication, real message sends and no dropped work. Verify delivery at both ends in a separate browser check. Use a host matching the final deployment and account for load-generator CPU when interpreting local throughput.

The landing-page scenario fetches only HTML and the initial script and stylesheet. The cold signup run loads HTML and creates synthetic accounts in one city. It excludes browser asset downloads, external latency, TLS, email, push and gaming. The default run uses existing sessions. Both model foreground polling, a WebSocket and occasional chat. The test does not exercise all browser-triggered refetches.
