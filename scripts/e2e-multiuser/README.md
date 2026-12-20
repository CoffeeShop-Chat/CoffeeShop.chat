# Multi-user test (5 users at once)

`run.mjs` opens 5 separate browser contexts, one per user. Each has its own
cookies, its own location a few hundred metres from the others, and a phone-sized
screen (Pixel 7). It then checks every feature that involves more than one person,
from the other users' side:

It complements `scripts/e2e/` (API-level, 50 seeded users against a test
database): this one drives the real UI in real browsers, signs users up the
normal way and can also run against the live site.

| Area | What it checks |
|---|---|
| Join | 5 accounts created (by API locally, by you on the live site) |
| Realtime | every user's WebSocket authenticates |
| Discovery | each user sees the other 4 in Active; match % stays within 0-100 |
| Feed | U1 posts **through the UI**; U2-U5 see it by API and on screen; U3 comments; U4 likes (twice = 1 like); like counts and `likedByMe` per user; no coordinates in the payload |
| Chat | U1 to U2 delivered live, U2 replies, history holds both; U2-U5 message U1 at the same moment and all 4 arrive; Chat tab shows the conversation |
| Ratings | U2 rates U1 after chatting; U3 rating U1 from the same IP (see limits); self-rating refused |
| Friends | request, accept, list, status (see limits: anonymous accounts are refused) |
| Duels | U3 challenges U4, U4 gets it live, both play, both get `duelComplete`, both agree on the score, rating moves, rematch; U5 matchmaking; U2 vs DuelBot to a result |
| Trivia / Support | TriviaBot `play` then an answer; SupportBot `help` |
| Safety | U5 ignores U1: post hidden, opens as 404, hidden both ways, DMs blocked, un-ignore; post report, duplicate report, user report from a conversation |
| Layout | screenshots of all 5 tabs for every user; flags any tab wider than the phone screen |
| Console | browser console errors per user |

Note: the server strips `<` and `>` from all user text, so test messages avoid them.

Each run writes `out/<time>/report.md`, `results.json` and the screenshots. The
exit code is 1 if any check failed.

## 1. Run it on a local copy first (default)

From the repo root:

```bash
docker compose -f docker-compose.yml -f scripts/e2e-multiuser/docker-compose.e2e.yml up --build -d
curl http://localhost:5050/api/health/trivia     # trivia seeds itself on first start

cd scripts/e2e-multiuser
npm install
npx playwright install chromium
node run.mjs                     # headless; add HEADLESS=false to watch the 5 windows
```

The override file does two things the plain `docker-compose.yml` doesn't:
- adds `http://localhost:5050` to `ALLOWED_ORIGINS`. Without it the production-mode
  server refuses the browser's WebSocket and its POST requests, because the browser's
  origin is port 5050 and only 5000 is allowed;
- raises the signup limit, so you can rerun without waiting an hour.

The local joining rule stays **open**, so no codes are needed. To test the invite step
too, add `INVITE_GATE_ENABLED: "true"` to the override, then:

```bash
docker compose exec app npx tsx scripts/mintInviteCodes.ts --count 5 --label e2e
CODES=AAAA-1111,BBBB-2222,CCCC-3333,DDDD-4444,EEEE-5555 node run.mjs
```

Start over with a clean database: `docker compose down -v`.

## 2. Then once on the live site

```bash
cd scripts/e2e-multiuser
TARGET=live CODES=CODE1,CODE2,CODE3,CODE4,CODE5 node run.mjs
```

On the live site the script does **not** create accounts. For each window in turn,
it types the code and presses Continue, then waits up to 15 minutes
(`SIGNUP_WAIT_MIN`) for you to finish the sign-up yourself in that window: I agree,
location, profile and the 18+ box. A suggested username is printed. When all 5 are
in, it runs the checks by itself.

The report and ignore checks add rows to the real moderation queue, so they are
**off** on live. Turn them on with `MODERATION=on`. The reports say "e2e ... automated
test, please dismiss".

## Limits that cause false failures from one machine

The server limits some things per IP address, and all 5 users share yours:

- **Sign-ups: 5 per hour per IP** (`SIGNUP_LIMIT_PER_HOUR`, default 5). Every attempt
  counts, failed ones too. On the live site one retry of any sign-up within the hour
  will get a 429.
- **Posts: 10 per 15 minutes per IP**, shared by all 5 users. The script posts once.
- **Messages: 30 per minute per IP** on the REST path (the script uses the WebSocket).
- **Ratings: unique per IP + rated user.** From one machine only the first user can
  rate a given person. The script marks U3's rating of U1 as a WARN, not a FAIL. To
  test it for real, run one user on a phone hotspot.
- **Friends are registered-only.** Invite-code accounts are anonymous, so a friend
  request returns 403 "Register to add friends" until both users link an email in
  Profile. The script reports this as a WARN.

## Options

| Variable | Default | Meaning |
|---|---|---|
| `TARGET` | `local` | `local` or `live` |
| `BASE_URL` | `http://localhost:5050` / `https://coffeeshop.chat` | server to test |
| `CODES` | none | comma-separated invite codes (required for live) |
| `HEADLESS` | `true` local, `false` live | show the browser windows |
| `BROWSER` | `on` | `off` runs every multi-user check over HTTP + WebSocket from Node (one cookie jar per user), for machines without Chromium. Skips UI posting, on-screen, screenshot and layout checks. Local only. |
| `MODERATION` | `on` local, `off` live | run ignore and report checks |
| `LAT`, `LNG` | 23.7808, 90.4142 | where the users stand |
| `SIGNUP_WAIT_MIN` | 15 | minutes to wait for each manual live sign-up |
