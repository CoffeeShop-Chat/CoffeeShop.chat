# Go-Live Checklist (Web Launch)

A single actionable list for cutting over to production. Derived from the pre-launch audits
(2026-06-12 and 2026-07-07, static + dynamic — invite-only GO; the audit reports are kept
privately, not in this repository). What remains below is **configuration, infrastructure, and verification** that must be done
on/around the Hetzner box. Tick each before announcing the launch.

> Legend: ☐ = to do · ✅ = already done in the repo

- ☐ **Ship the code fixes:** the 2026-07-07 pre-launch hardening (audit items A1–A3, B1–B14, plus
  the a11y/Docker/trivia fixes) must be **merged and built into the launch image** — verify HEAD of
  the deployed commit includes them (they were the launch-conditions from the audits, not optional).
  Don't trust an older "code findings already merged" claim; check the commit.

---

## 1. Production environment (`.env.production` on the box)

Copy `.env.production.example` → `.env.production` and fill real values. The template now lists
every launch-critical var.

- ☐ **Joining rule:** set `INVITE_GATE_ENABLED=true` for the first boot and mint invite codes (`scripts/mintInviteCodes.ts --count N`) — distribute one per invitee. Without it, signup is open to anyone with the URL. The rule can later be changed in the admin panel's Joining tab (or `PUT /api/admin/join-policy` for scripting), which then overrides this variable. **After boot, confirm the startup log line reads `Joining rule: CODE — signup is restricted` and `GET /api/join/policy` returns `"rule":"code"`** — the variable matches truthy values but a typo still fails open, so verify it (audit A3). If you choose a nearby rule for a venue, note that sign-up is limited per IP address to `SIGNUP_LIMIT_PER_HOUR` attempts an hour (default 50, see the next item) and per browser to five an hour (and 10 location checks per minute), refused attempts included; people on one venue Wi-Fi usually share an address, so no more than that many can join per hour from it. Known limit, not yet tuned for venues.
- ☐ **Sign-up limit (`SIGNUP_LIMIT_PER_HOUR`)** — confirm the startup log shows the intended shared IP ceiling (default 50 attempts per hour). Check for an old explicit value of 5. Each signup cookie also has a five-attempt hourly budget. Test several clients behind one network and monitor 429s before adjusting limits.
- ☐ **Sign-up human check (`TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`)** — before the joining rule goes `open`. In the Cloudflare dashboard: Turnstile → Add widget → hostname `coffeeshop.chat`, mode **Managed**; copy both keys into `.env.production` and restart. The site does not have to be moved to Cloudflare. **Release the apps first:** versions without the check cannot create accounts once it is on. After boot, confirm the log line `Sign-up human check: on` (not `MISCONFIGURED`), run the smoke script with `EXPECT_HUMAN_CHECK=on` (§7), then make one account on the website (in a private window) and one in each app. Most people see no box on the website: it appears only when Cloudflare wants a click.
- ☐ **Admin second sign-in step (`ADMIN_TWO_STEP_KEY`)** — **required.** `openssl rand -hex 32`. Without a valid key nobody can sign in to the admin panel (503). After boot, confirm the startup log line reads `Admin two-step sign-in: key set (ADMIN_TWO_STEP_KEY)`. Keep a copy somewhere safe: if it is lost, every admin sets the step up again (`scripts/resetAdminTwoStep.ts`).
- ☐ **Admin panel address (`ADMIN_PANEL_PATH`)** — optional. Unset, the panel is at `/admin`. Set one path segment of your own (letters, digits, `-`, `_`) to keep scanners off the obvious address; it is a hurdle, not protection. After boot, confirm the startup log line reads `Admin panel: custom address set (ADMIN_PANEL_PATH)` — a value that is not one plain segment is ignored and the line says so. The value itself is never logged, so keep a note of it.
- ☐ **`VITE_GA4_MEASUREMENT_ID`** — optional; decide it before the build. Unset, nothing is loaded from Google. Set (your own GA4 property's `G-…` ID), the website asks each visitor first and loads Google Analytics only after **Allow** (the consent prompt, since 2026-12-26), reports public pages only, and sends country and account type but no age, gender or interests. The Privacy Policy must describe it (the current one does). The value is baked into the page at build time, so changing it needs a rebuild, not a restart. `.env.production.example` leaves it empty.
- ☐ **`FREE_PRO_UNTIL`** — **LAUNCH BLOCKER.** Set to ~launch + 6 months (UTC ISO-8601, e.g.
  `2027-06-30T00:00:00Z`). If unset, **no user gets Pro features** (ghost mode etc. return 403),
  silently breaking the free-Pro launch plan. See `docs/...` / `server/entitlements.ts`.
- ☐ **`APP_URL=https://coffeeshop.chat`** — without it, auth-email links embed `localhost`.
- ☐ **`IP_HASH_SECRET`** — `openssl rand -hex 32` (stable IP pseudonymization across restarts).
- ☐ **`ALLOWED_ORIGINS` / `CANONICAL_HOST`** = `coffeeshop.chat` (do NOT copy the local `.env`,
  which is localhost → CORS would reject every browser request).
- ☐ **`RESEND_API_KEY` + `FROM_EMAIL`** — required for verification / magic-link / password-reset
  emails (a verified Resend sender).
- ☐ **`SENTRY_DSN`** — optional, and unset on coffeeshop.chat. The Privacy Policy does not list Sentry as a recipient of data: before setting it, add it there (what is sent and where) and check what an error event carries. Without it, errors are in the server log only.
- ☐ **`FIREBASE_SERVICE_ACCOUNT_JSON`** — the Firebase service account key as one single-quoted line
  of JSON, for push notifications. Optional; without it the server sends no push at all. A key file
  path does not work in the container. Verify after boot: `GET /api/server-info` shows a
  `pushProjectId`.
- ☐ **`VITE_FIREBASE_*` (×7)** — must be present **at build time** on the box for web push (they
  are baked into the client bundle). Optional; web push is off if unset. In the Docker stack only
  `VITE_GA4_MEASUREMENT_ID` is handed to the build (a build argument in `Dockerfile` and
  `docker-compose.prod.yml`); an env file under `client/` is **not** copied into the image
  (`.dockerignore` leaves out `.env*` files in every folder), so web push there needs the seven
  values added as build arguments in the same way. **Deferred on coffeeshop.chat for the public
  launch:** left unset on purpose; the site says notifications work while the tab is open.
- ☐ **Deliberately left UNSET** during the free-Pro phase (fail-closed):
  `APP_ATTEST_APP_ID`, `PLAY_INTEGRITY_*`. Leave them out.
- ☐ `chmod 600 .env.production`; confirm it is **never** committed to any repo/pipeline.

## 2. Database

- ☐ **Enable PostGIS** on the production DB (`db/migrations/enable_postgis.sql`). Without it,
  discovery + local feed return **empty results silently** (not an error). Confirm it ran in the
  migrate step.
- ☐ Confirm the schema migrate ran (`npm run db:push` / the one-shot migrate service).
- ☐ **Verify the `ON DELETE CASCADE` foreign keys exist** on the prod DB. The 2026-07-07 live pass
  found that not every FK cascades (e.g. `anonymous_sessions`); the app's erasure path handles this,
  but a missing cascade elsewhere would silently orphan PII on account deletion (audit B5). Spot-check
  with `\d+ <table>` or query `pg_constraint` for the user-referencing tables.
- ☐ Verify the trivia pool in prod: every interest × difficulty cell above its floor
  (`npm run trivia:stats`). A fresh database gets only a small starter set from `npm run ensure:trivia`.
  Vocabulary quiz was removed — nothing to seed there.
- ☐ **After the trivia import**, apply `db/fixes/2026-07-07-trivia-content-fixes.sql`
  (`psql "$DATABASE_URL" -f db/fixes/2026-07-07-trivia-content-fixes.sql`) — fixes a blank answer
  option + a grammar error. Idempotent; safe to re-run (audit #8).

## 3. Backups

- ☐ Configure the **nightly `pg_dump` cron on the VPS** writing off-box (runbook step B8) — the
  current launchd job is macOS-local and does **not** apply to Hetzner.
- ☐ **Backup key:** create the `age` key pair on your own machine, set `BACKUP_AGE_RECIPIENT` in
  `.env.production`, and store the private key somewhere that outlives your laptop (never on the
  server). Without it no backup can be restored.
- ☐ **Where do pruned backups go?** On a personal OneDrive account they sit in the recycle bin
  for 30 more days. Empty it at least every two weeks, or use storage that deletes for good, so
  that the time the Privacy Policy gives for backups holds (hosting guide, B8).
- ☐ **Backup alarm:** the second cron line (`deploy/backup-check.sh`) is in place and
  `deploy/backup-check.sh --test` reached your mailbox.
- ☐ **Run one backup and a test restore** into a throwaway DB before accepting traffic. Backups
  aren't real until a restore is proven.

## 4. TLS / DNS (order matters)

- ☐ Bring the stack up and let **Caddy obtain the certificate** first.
- ☐ **Verify HTTPS fully works before cutting DNS over.** The app sends an HSTS `preload` header —
  a broken cert can lock browsers out of the domain for up to a year.
- ☐ Then point the `coffeeshop.chat` A/AAAA records at the box.

## 5. Monitoring

- ☐ **External uptime probe + alert** on `GET https://coffeeshop.chat/api/health` (e.g. UptimeRobot
  / Better Uptime, 5-min interval, email/Telegram alert). Nothing detects an outage today.
- ☐ Only if `SENTRY_DSN` is set: confirm Sentry is receiving events (trigger a test error or check the dashboard).

## 6. Legal / public docs ✅ (done in-repo — verify they render in prod)

- ✅ TOS + Privacy now disclose **Beans/Pro (earn-only — no payments are taken)**, **peer-to-peer voice notes**
  (audio never stored), **Google Analytics (GA4)**, distance grid-snapping, and self-service
  export/delete. `CHILD-SAFETY.md` reflects the honest closed-beta posture.
- ☐ **LAUNCH GATE — legal sign-off.** Have TOS / Privacy / Child-Safety **reviewed by counsel**
  (Bangladesh + GDPR for any EU invitees; the CSAE reporting obligation the Child-Safety policy
  commits to). They are accurate to the app but are not legal advice — this is a standing gate.
- ☐ Confirm `/TOS.md`, `/PRIVACY.md`, and `/child-safety` load correctly on the production domain.

## 7. Final production smoke (after deploy)

Most of this is automated — run the smoke script on the box (creates one throwaway
user, erases it, otherwise read-mostly):

```bash
BASE_URL=https://coffeeshop.chat EXPECT_RULE=code INVITE_CODE=<a-minted-code> bash scripts/prod-smoke.sh
```

`EXPECT_RULE` is the joining rule the server is meant to have (`open`, `code`, `nearby`,
`nearby_or_code`); the run fails if the server's rule is another one. It checks: TLS cert valid ·
health/db · HTTPS-redirect + HSTS + nonce-CSP · unknown `/api`→404 · the joining rule itself ·
sign-up without a code refused **with the rule's own answer** (`403 JOIN_CODE_REQUIRED`; a rate limit or
a server error is not a refusal) · valid-code sign-up · set-location · people list (PostGIS) ·
**ghost mode (fails if `FREE_PRO_UNTIL` is unset)** · a duel against the bot (asked for with `vsBot`,
so no real person is challenged; fails if the duel landed on a person) · magic-link request · the throwaway
account erased **and its session dead** · the admin page.

Exit code 0 = every check ran and passed. 1 = a check failed. 2 = incomplete: an input was missing
(for example no `INVITE_CODE` on a server that needs one), so a required check did not run. Only 0
counts. Against a local server use `EXPECT_RULE=open PROFILE=local` (no TLS, header or admin-page
requirement).

**With the sign-up human check on**, add `EXPECT_HUMAN_CHECK=on` (the run then fails if the check is
off; `off` works the other way, and left out the script only reports the state). The script reads the
state from `GET /api/signup/check` and then also checks that the apps' page (`/human-check`) is served,
that the page policy lets Cloudflare load, and that a sign-up **without a token** is refused with
`403 HUMAN_CHECK_REQUIRED` (the server asks for the token before it looks at an invite code, so the
joining rule's own refusal is not reached). A misconfigured check (`503 HUMAN_CHECK_UNAVAILABLE`) fails
the run and names the cause. The script cannot pass the check itself, so the signed-in checks are
**not run** (exit 2) unless a person hands it a token:

```bash
# 1. Open https://coffeeshop.chat/human-check in a browser and wait for the check to pass.
# 2. In the browser's developer console:  document.querySelector('[name="cf-turnstile-response"]').value
# 3. Within five minutes (a token works once):
BASE_URL=https://coffeeshop.chat EXPECT_RULE=code EXPECT_HUMAN_CHECK=on INVITE_CODE=<a-minted-code> \
  HUMAN_CHECK_TOKEN=<the token> bash scripts/prod-smoke.sh
```

Without a token, do the signed-in items below by hand, plus the two the script names at its end: one
sign-up on the website and one in each app, and (on a server that uses invite codes) a sign-up with a
wrong code being refused. Do the website sign-up in a private window: in a normal one it replaces your
own session, and an account without an email is then gone.

Then tick the remaining manual items:

- ☐ **Invite gate live:** signup with a valid minted code succeeds; signup with no/invalid code is refused.
- ☐ Create an anonymous user; set a location; see nearby users (proves **PostGIS** works).
- ☐ Send a chat message over WebSocket end-to-end.
- ☐ Play a quick duel (vs bot).
- ☐ Check [ranked and casual play, safety holds and review](../08_security/07_fair_play_and_contact_safety.md) on staging. Test a verified pair on physical devices, a mixed-client match, and a resumed question. Confirm that safety holds stop both incoming and outgoing contact and that reporting remains available to the other participant.
- ☐ With `FREE_PRO_UNTIL` set: confirm a fresh user can enable **Ghost Mode** (proves the
  free-Pro window is active).
- ☐ Admin login at `<ADMIN_PANEL_PATH>/login` (`/admin/login` unless you set `ADMIN_PANEL_PATH`; pass the same value to `scripts/prod-smoke.sh`). The first sign-in of each admin asks them to set up the second step with an authenticator app and save their backup codes.
- ☐ Trigger an auth email (magic-link request) and confirm the link uses `https://coffeeshop.chat`.

---

**Android closed test** runs on its own track (12-tester / 14-day Play clock) and is independent of
this web launch.

## Moderation rollout

- Run `npm test -- contactReview moderationWeb ageAssessment` against the dedicated test database. After the safety migration, rehearse two synthetic contact reports, an evidence update, simultaneous decisions and early release. Verify SupportBot notices and moderator coverage.
- Rehearse [ban evasion review](../08_security/01_security_baseline.md) with synthetic accounts. Verify the signup marker and ban review tables, stable IP hash secret, SupportBot notices and early dismissal. Check that a different person on the same Wi-Fi remains unaffected and the appeals mailbox is monitored.
- Leave `AGE_VERIFICATION_PROVIDER` empty unless the [targeted age verification checklist](../08_security/07_fair_play_and_contact_safety.md#targeted-age-verification) has been completed. Test manual appeals and the disabled state.
- Verify the age and child-safety cases in [Moderation readiness](../08_security/06_moderation_readiness.md) with synthetic users before release. Confirm SupportBot is active, the staff mailbox is monitored and a moderator can release a mistaken hold. Check the appeals contact in the web, mobile and server notices. The age hold has no automatic expiry. Ensure reviewers can cover pending cases.

- Start the upgraded server before releasing the web or mobile clients. The startup migration adds `banned_users.appeal_policy` and creates `ban_appeals`, `closed_inboxes`, `chat_dismissals`, `moderation_case_work`, `moderation_deliveries`, `moderation_observations`, `moderation_pilot_jobs` and `moderation_pilot_reviews`. A failure stops startup. Confirm the existing SupportBot is active.
- Verify a closed inbox from another account, then send an outbound message and verify the reply. Confirm that reporting remains available while posting is paused.
- Complete the server rollout on all instances before using case assignments. Older instances do not enforce claims. On staging, use two staff sessions to confirm that only one can claim a synthetic case, that **My cases** updates, and that a handed-off case requires a different reviewer.
- Confirm that **Due soon** and **Overdue** are visible in Moderation. Run `npm run moderation:mail` to check the staff recipient, sender, provider and optional queue link without sending. Follow [Moderation readiness](../08_security/06_moderation_readiness.md) for an approved delivery test and known limits on age detection.
- For optional [emergency operator alerts](../07_business_process/02_user_and_admin_management.md#527-emergency-operator-alerts), set `REVIEWER_EMERGENCY_EMAIL` on every app instance. Check that `npm run moderation:mail` reports `reviewerEmergency` as `ready` before relying on it.
- Set `MODERATION_ALERT_EMAIL` to a monitored staff mailbox, with `RESEND_API_KEY`, verified `FROM_EMAIL` and the public HTTPS origin in `APP_URL` for the queue link. Restart the app. Without a valid origin the worker sends counts only. Without the sender, key or recipient use the panel directly. Check the mail provider's delivery and quota before relying on alerts. The panel shows the most recent provider acceptance.
- Check the existing backlog before starting the worker. Reports already due soon or overdue qualify for reminders on the first sweep. If the database previously used a non-UTC time zone, compare a sample of older opening times against known events. The upgrade preserves stored times.
- New reports wake the mail worker after about one second. A 30-second sweep retries missed work. The digest runs from 09:00 Dhaka time and covers the previous local date. It also gives the number of waiting invitation requests, if there are any. Failed claims are eligible after five minutes. A crash after delivery but before confirmation can cause a duplicate.
- Optional AI review requires a separately provisioned local [Ollama chat API](https://docs.ollama.com/api/chat) at `127.0.0.1:11434` in the app's network namespace. In a container, the host's loopback is separate. Disable cloud access [on the daemon](https://docs.ollama.com/faq) using `OLLAMA_NO_CLOUD=1`, restart it and verify the daemon configuration. Configure that variable on the application too, plus `MODERATION_LOCAL_MODEL` naming an installed local model. Keep the setting blank until the operator has checked privacy, logging and accuracy on representative Bengali, English and Banglish examples. Never proxy this endpoint to an external provider.
- Leave `MODERATION_AI_PILOT` and `MODERATION_PILOT_REVISION` unset for launch. Follow the [DM pilot release and rollback guide](../06_analytics/05_moderation_pilot.md) for a separate trial. Stop any approved pilot in the panel before changing AI settings.
- For [observation on closed cases](../06_analytics/03_moderation_observation.md), rehearse with `npm run moderation:observe -- --run` using synthetic cases and command-scoped settings first. Set `MODERATION_OBSERVE=1` together with the two local model variables on every instance to disable summaries and enable optional comparisons. Clear the model name as well as the observation flag when disabling all AI.
