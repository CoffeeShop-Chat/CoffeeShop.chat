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

- ☐ **Joining rule:** set `INVITE_GATE_ENABLED=true` for the first boot and mint invite codes (`scripts/mintInviteCodes.ts --count N`) — distribute one per invitee. Without it, signup is open to anyone with the URL. The rule can later be changed in the admin panel's Joining tab (or `PUT /api/admin/join-policy` for scripting), which then overrides this variable. **After boot, confirm the startup log line reads `Joining rule: CODE — signup is restricted` and `GET /api/join/policy` returns `"rule":"code"`** — the variable matches truthy values but a typo still fails open, so verify it (audit A3). If you choose a nearby rule for a venue, note that sign-up is limited per IP address to 5 account creations per hour (and 10 location checks per minute), refused attempts included; people on one venue Wi-Fi usually share an address, so only about five can join per hour from it. Known limit, not yet tuned for venues.
- ☐ **Sign-up limit (`SIGNUP_LIMIT_PER_HOUR`)** — leave unset for the default of 5 sign-up attempts per hour per IP address. Raise it (about `30`) only on a server where many people join from one shared address, such as a venue's Wi-Fi; refused attempts count too. After boot, confirm the startup log line `Sign-up limit: N attempts per hour per address` shows the value you meant — a value that is not a positive whole number is ignored and the line says so.
- ☐ **Admin second sign-in step (`ADMIN_TWO_STEP_KEY`)** — **required.** `openssl rand -hex 32`. Without a valid key nobody can sign in to the admin panel (503). After boot, confirm the startup log line reads `Admin two-step sign-in: key set (ADMIN_TWO_STEP_KEY)`. Keep a copy somewhere safe: if it is lost, every admin sets the step up again (`scripts/resetAdminTwoStep.ts`).
- ☐ **Admin panel address (`ADMIN_PANEL_PATH`)** — optional. Unset, the panel is at `/admin`. Set one path segment of your own (letters, digits, `-`, `_`) to keep scanners off the obvious address; it is a hurdle, not protection. After boot, confirm the startup log line reads `Admin panel: custom address set (ADMIN_PANEL_PATH)` — a value that is not one plain segment is ignored and the line says so. The value itself is never logged, so keep a note of it.
- ☐ **`VITE_GA4_MEASUREMENT_ID`** — **leave UNSET at launch.** GA4 analytics is off when unset; do not enable it until a cookie-consent gate exists, because the client would otherwise send coarse location + demographics to Google without consent (audit A1). (The `.env.production.example` value is a placeholder — clear it.)
- ☐ **`FREE_PRO_UNTIL`** — **LAUNCH BLOCKER.** Set to ~launch + 6 months (UTC ISO-8601, e.g.
  `2026-12-19T00:00:00Z`). If unset, **no user gets Pro features** (ghost mode etc. return 403),
  silently breaking the free-Pro launch plan. See `docs/...` / `server/entitlements.ts`.
- ☐ **`APP_URL=https://coffeeshop.chat`** — without it, auth-email links embed `localhost`.
- ☐ **`IP_HASH_SECRET`** — `openssl rand -hex 32` (stable IP pseudonymization across restarts).
- ☐ **`ALLOWED_ORIGINS` / `CANONICAL_HOST`** = `coffeeshop.chat` (do NOT copy the local `.env`,
  which is localhost → CORS would reject every browser request).
- ☐ **`RESEND_API_KEY` + `FROM_EMAIL`** — required for verification / magic-link / password-reset
  emails (a verified Resend sender).
- ☐ **`SENTRY_DSN`** — server error capture from day one.
- ☐ **`FIREBASE_SERVICE_ACCOUNT_JSON`** — the Firebase service account key as one single-quoted line
  of JSON, for push notifications. Optional; without it the server sends no push at all. A key file
  path does not work in the container. Verify after boot: `GET /api/server-info` shows a
  `pushProjectId`.
- ☐ **`VITE_FIREBASE_*` (×7)** — must be present **at build time** on the box for web push (they
  are baked into the client bundle). Optional; web push is off if unset.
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
- ☐ Seed/verify the trivia pool exists in prod (10k+ questions, all cells above floor).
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
- ☐ Confirm Sentry is receiving events (trigger a test error or check the dashboard).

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
BASE_URL=https://coffeeshop.chat INVITE_CODE=<a-minted-code> bash scripts/prod-smoke.sh
```

It checks: TLS cert valid · health/db · HTTPS-redirect + HSTS + nonce-CSP · unknown `/api`→404 ·
invite gate (ACTIVE + no-code refused + valid-code signup) · set-location · discovery (PostGIS) ·
**ghost mode (fails if `FREE_PRO_UNTIL` is unset)** · duel-vs-bot · magic-link request. Exit 0 = all
hard checks passed. Then tick the remaining manual items:

- ☐ **Invite gate live:** signup with a valid minted code succeeds; signup with no/invalid code is refused.
- ☐ Create an anonymous user; set a location; see nearby users (proves **PostGIS** works).
- ☐ Send a chat message over WebSocket end-to-end.
- ☐ Play a quick duel (vs bot).
- ☐ With `FREE_PRO_UNTIL` set: confirm a fresh user can enable **Ghost Mode** (proves the
  free-Pro window is active).
- ☐ Admin login at `<ADMIN_PANEL_PATH>/login` (`/admin/login` unless you set `ADMIN_PANEL_PATH`; pass the same value to `scripts/prod-smoke.sh`). The first sign-in of each admin asks them to set up the second step with an authenticator app and save their backup codes.
- ☐ Trigger an auth email (magic-link request) and confirm the link uses `https://coffeeshop.chat`.

---

**Android closed test** runs on its own track (12-tester / 14-day Play clock) and is independent of
this web launch.
