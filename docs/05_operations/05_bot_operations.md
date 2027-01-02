# Bot Operations

GeoWhisper ships two first-party bots: **TriviaBot** and **SupportBot**. Both are implemented as regular user accounts flagged in the `bot_users` table, with no location and all interests enabled. They receive messages via the same WebSocket handler as human users, with bot-specific dispatch at `server/routes.ts`.

---

## TriviaBot

### Initialization (`server/initializeTriviabot.ts`)

`initializeTriviabot()` is called once during server startup, after the HTTP server binds to its port (`server/index.ts` line 392). The sequence is:

1. Look up username `TriviaBot` in the database.
2. If the user exists, ensure it is marked in `bot_users` with `botType: 'triviabot'`.
3. If the user does not exist, create it (no location, all interests, auto-generated `bottts`-style avatar).
4. In both cases, call `seedTriviaQuestionsIfEmpty()`.
5. After seeding, validate that `total > 0`. If the database is still empty after seeding, the initializer **throws**, which causes a hard startup failure (logged as `CRITICAL: No trivia questions in database after seeding!`). This fail-fast behaviour prevents the bot from running silently without question data.

### Trivia Question Dataset

The built-in dataset (`server/seedTriviaQuestions.ts`) ships **225 hand-written sample questions**: 15 for each of the 15 interests in `shared/constants.ts#INTERESTS` (5 easy, 5 medium, 5 hard). Science, Politics, Movies, Photography and Anime were added on 2026-12-16; before that a fresh install had no questions in those five. `tests/unit/seedTriviaQuestions.test.ts` fails if an interest drops below 15 questions or loses a difficulty. The startup log reports the array's real length. This is the fallback if no external import has been run.

**Current state (2026-12-31):** 9,960 servable questions. The table below is the 2025-11-28 import, kept for history; it predates the AI-generated questions.

**Quality check and clean-up, 2026-12-11.** A 1% random sample of production (121 questions) found ~98% of answers correct but two systemic problems, both fixed on production that day:
- **Mis-filed imports.** The importers mapped whole source categories ("General Knowledge", "History", "Society & culture") to Philosophy and The Trivia API's general knowledge to Science: 678 of Philosophy's 889 questions were imports of that kind. 661 were re-filed into their real interest, 111 that fit none were switched off. Philosophy is now thin at medium (22) and hard (33).
- **Reworded copies.** Only identical wording was caught, so 2,411 questions were the same fact reworded (23 Picasso questions were three facts). They were switched off, one kept per fact.
Also switched off: 14 wrong or disputed answers. Fixed: 3 answers, 14 leftover HTML codes, 11 problems found in the sample. Nothing was deleted: switched-off rows have `status='rejected'`, `is_active=false` and `meta.qc='2026-12-11'` (copies also `meta.duplicateOf`), so one UPDATE undoes it. A dump of the table from before is on the server in `backups/trivia-questions-before-cleanup-2026-12-11.sql.gz`, with a change record beside it.

**Philosophy refilled the same day:** 273 new medium and hard questions, so Philosophy has 168 easy, 183 medium and 145 hard. They were generated with `AI_TOPOLOGY=claude-dual` against a **local mirror of production's question table** (so the duplicate and copy checks saw what production has), reviewed by hand, then imported with `scripts/import-ai-trivia.ts` inside the production app container. Two lessons: a bare "hard" topic produced specialist-level questions (untranslated technical terms, minor figures), so the hard topics carried the audience in the topic text ("hard for a well-read general trivia player, not specialist scholarship"); and the reworded-copy check misses repeats whose answers are worded differently ("Moore's paradox" / "G. E. Moore's"), so a looser same-category review that ignores the answer found 21 more, removed by hand.

**Second pass, 2026-12-16** (production 9,791 → 9,391 servable). Backups of `trivia_questions` before each step are in `backups/` on the server (`trivia-questions-before-*-2026-12-16.sql.gz`).
- **Repeats with differently worded answers.** The copy check now compares answers by their words (brackets, punctuation and "the/a/an" ignored; one answer's words all inside the other's), so "Legs" matches "Legs (quadriceps and glutes)" and "Picasso" matches "Pablo Picasso", while "Eyes"/"Ears" stay apart. Over the live pool it found 474 candidates; **Opus confirmed 463** (it rejected different facts that share a name, such as three Beatles songs, or "Magnavox" vs "Magnavox Odyssey"), which were switched off with `meta.qc='2026-12-16'` and `meta.duplicateOf`. A rule alone still misfires about 1 in 20 on differently worded answers: confirm one-off clean-ups with a model.
- **Joke wrong answers in easy questions** ("What does a plank strengthen? Core | Ears, Fingers, Hair"). Sonnet flagged 652 of 4,305; Opus rewrote them; a second Opus pass rejected any set with an arguably correct option. Sonnet alone was not safe here: its replacement "wrong" answers were often right (Swimming / Cycling / Rowing for "Which is a form of cardio?"). 499 rewritten (old answers in `meta.previousWrongAnswers`, marker `meta.qcJokeAnswers`), 11 flawed questions off (`meta.qc='2026-12-16-joke'`).
- **Medium Philosophy too academic.** Opus graded 183 against the medium audience: 53 kept, 14 to easy, 66 to hard (`meta.qcDifficulty`), 50 off as specialist or arguable (`meta.qc='2026-12-16-philosophy-medium'`). Tell the grader that Philosophy also covers **mythology, religions and belief systems** (the importer files them there), or it switches those off as "not philosophy". The refill (130 questions, same mirror method as below) was reviewed by hand: 4 reversed repeats removed ("What does eudaimonia mean?" vs "Which Greek term means flourishing?": the copy check cannot see these, since the answers differ) and 10 moved to hard. Philosophy is now 175 easy / 167 medium / 221 hard.
- **Prevention.** Generation and checking prompts state who each difficulty is for (`DIFFICULTY_AUDIENCE` in `server/ai/cliProviders.ts`) and forbid silly or joke wrong answers.

**A world audience, 2026-12-31** (production 9,920 → 9,861 servable). The founder found too many baseball questions and too little cricket. Sonnet labelled every live question by who could fairly answer it, and Opus judged each one Sonnet called local. Only 78 were fair only for people from one place; the fault was **balance**: the four big US sports were 26% of Sports against 4% cricket, and 29% of Politics was about the United States.
- **Off:** those 78 and 185 surplus ones on US sports and US politics (`meta.qc='2026-12-31-world'`, reason in `meta.qcReason`). **Added:** 204 on football, cricket, the Olympics, tennis and world politics (`meta.batch='2026-12-31-world'`). **Reworded:** "soccer" to "football" in 55 (old text in `meta.previousText`).
- **Now:** Sports is 22% football, 13% Olympics and athletics, 12% cricket, 10% tennis and 10% for the four US sports together. The United States is 13% of Politics.
- **Repeats:** 95 of 299 new questions repeated a live one or each other, mostly the other way round or reworded, and the import checks missed them. Give Opus both lists and ask for repeats before importing a batch.
- **Prevention:** `WORLD_AUDIENCE` in `server/ai/cliProviders.ts` tells the author and the checker where the players live, and `npm run trivia:stats` warns when more than 20% of a topic mentions the United States (`server/triviaBalance.ts`, a rough keyword count).
- **Backup:** `backups/trivia-questions-before-world-2026-12-31.sql.gz` on the server. The change was one transaction that checks its own counts before it commits, rehearsed on a restored copy.
- **Movies and Music, same day** (9,861 → 9,960 servable): 100 surplus questions on American films off (`meta.qc='2026-12-31-world-2'`), 199 added (121 Movies, 78 Music; `meta.batch='2026-12-31-world-2'`) on films and music from Asia, Africa, Latin America and Europe. The United States went from 80% to 62% of Movies and from 35% to 32% of Music. Of the new questions, 51 more were dropped as repeats before the import. Backup: `backups/trivia-questions-before-world-2-2026-12-31.sql.gz`.

Both causes are closed in the code: the category tables (`server/triviaImportCategories.ts`) no longer import mixed general-knowledge categories, and every import path refuses reworded copies (below).

The production database was last bulk-imported on 2025-11-28 and contained **3,120 questions**:

| Interest | Questions | Coverage |
|---|---|---|
| Gaming | 763 | Excellent |
| Philosophy | 456 | Very Good |
| Art | 357 | Very Good |
| Travel | 339 | Very Good |
| Literature | 280 | Good |
| Music | 261 | Good |
| Technology | 205 | Good |
| Movies | 172 | Moderate |
| Sports | 125 | Moderate |
| Science | 57 | Limited |
| Anime | 52 | Limited |
| Politics | 23 | Very Limited |
| Fitness | 15 | Very Limited |
| Food | 15 | Very Limited |

**Difficulty distribution:** Easy 999 (32%) · Medium 1,426 (46%) · Hard 695 (22%)

### Seeding and Import Scripts

| Command | What it does |
|---|---|
| `npm run ensure:trivia` | Checks DB; seeds only if empty; exits cleanly. Use this after DB resets. |
| `npm run seed:trivia` | Unconditionally inserts the 225 built-in questions (`server/seedTriviaQuestions.ts`). |
| `npm run fetch:trivia` | Imports from OpenTDB API (normal mode). |
| `npm run fetch:trivia:max` | OpenTDB maximum mode. Expect many duplicate skips (18,990+ on last run). |
| `npm run fetch:food` | Imports from The Trivia API (food/additional categories). |
| `npm run fetch:thetriviaapi` | Imports ALL The Trivia API categories (broader pool expansion). |
| `npm run fetch:all` | Runs `fetch:trivia:max` then `fetch:food`. |
| `npm run backfill:trivia:hash` | Backfills `normalized_hash` on existing rows and deactivates duplicates — run before `db:push` on a DB that already has questions. |
| `npm run trivia:stats` | Prints per-interest question counts and difficulty breakdown. Set `TRIVIA_MIN_PER_CELL` to tune the coverage-floor warning threshold (default 20). |

All import scripts are idempotent: deduplication is enforced at the DB level via a SHA-256 `normalized_hash` unique index (Phase 1+). Inserts use `onConflictDoNothing`, so re-running a fetch is safe. That hash only catches identical wording, so on top of it every import path — the two importers, `import:trivia:ai` and the AI generator (before verification, so copies cost no verifier calls) — refuses **reworded copies**: same interest, same correct answer, and wording close by TF-IDF cosine ≥ 0.7 (`server/triviaSimilarity.ts`; the threshold was hand-checked in the 2026-12-11 clean-up, where 0.6 merged different facts). The importers also refuse text that still holds an HTML code after decoding (`server/triviaText.ts`). Questions created one at a time in the admin panel are not checked. The serving layer (`getRandomQuestion`, `pickDuelQuestionIds`) only considers `is_active = true AND status = 'published'` questions and records each serve in `user_question_history` so the same question is not repeated for a given user across solo games and duels.

### Difficulty Progression (`server/triviaGameEngine.ts`)

Games always start at **easy** difficulty. The `TriviaGameEngine.getNextDifficulty()` method implements these rules:

| Current difficulty | Answer correct | Next difficulty |
|---|---|---|
| easy | yes | medium |
| easy | no | easy (unchanged) |
| medium | yes | hard |
| medium | no | easy |
| hard | yes | hard (unchanged) |
| hard | no | easy |

Skipping a question (`skip` / `next`) is treated as an incorrect answer for difficulty purposes.

**Points per difficulty:**

| Difficulty | Points awarded |
|---|---|
| easy | 10 |
| medium | 20 |
| hard | 30 |

### Difficulty Fallback Logic

When no question exists at the requested difficulty for the selected interest, `TriviaGameEngine.getNextQuestion()` applies a fallback cascade:

1. Try the requested difficulty.
2. If not found, iterate through `['easy', 'medium', 'hard']` (skipping the already-tried level) and use the first match.
3. If still nothing found for the selected interest, try each of the user's other active interests at `easy`.
4. If no question is found at all, throw with the user-facing message: *"Sorry, I don't have any trivia questions available right now."*

When a fallback occurs, the session's `currentDifficulty` is updated to the actual difficulty of the question served, so points and future progression remain accurate. Fallback events are logged:

```
[TriviaGameEngine] No questions at medium, trying easy...
[TriviaGameEngine] Using fallback interest: Gaming
```

Interests with limited coverage (Politics: 23, Fitness: 15, Food: 15) will trigger fallbacks most frequently.

### TriviaBot Commands Reference

All commands are case-insensitive and leading/trailing whitespace is stripped. Answers can be provided as a number (1–4) or as the full answer text.

#### Game Control

| Command(s) | Behaviour |
|---|---|
| `start` / `play` / `yes` | Start a new game (all user interests, easy difficulty) |
| `play <interest>` | Start a game filtered to a specific interest (e.g., `play science`) |
| `play all` | Start a game using all user interests (explicit) |
| `stop` / `quit` / `exit` | End the current game; display final score |
| `restart` / `new game` | End current game and immediately start a new one |
| `skip` / `next` | Skip the current question (treated as incorrect; difficulty may drop) |
| `no` | Decline to play (only when no active session) |

#### Information

| Command(s) | Behaviour |
|---|---|
| `score` / `stats` | Show current score, questions answered, streak, and difficulty |
| `help` / `?` | Show the full command list |
| `interests` | Show user's selected interests and active filter |

#### Interest Filtering (mid-game or before game)

| Command(s) | Behaviour |
|---|---|
| `set <interest>` | Restrict questions to one interest for the current session |
| `set all` | Remove the filter; use all user interests |

Available interests (must match a profile interest exactly, case-insensitive): Technology · Sports · Science · Philosophy · Politics · Gaming · Music · Art · Literature · Movies · Travel · Food · Fitness · Photography · Anime.

#### Answering Questions

```
Bot: What is the capital of France?
     1. London
     2. Paris
     3. Berlin
     4. Madrid

You: 2         ← by number
You: Paris     ← by text (case-insensitive, exact match)
```

#### Quick Reference Table

| Command | Aliases | When available |
|---|---|---|
| `start` | `play`, `yes` | No active session |
| `play <interest>` | — | No active session |
| `play all` | — | No active session |
| `stop` | `quit`, `exit` | Any time |
| `restart` | `new game` | Active session |
| `skip` | `next` | Active session, question pending |
| `score` | `stats` | Active session |
| `help` | `?` | Any time |
| `interests` | — | Any time |
| `set <interest>` | — | Active session |
| `set all` | — | Active session |
| `no` | — | No active session |

### Session Management

- One active game session per user at a time (tracked in `trivia_game_sessions` table).
- Sessions survive server restarts (persisted in the database).
- Idle sessions (no activity for >1 hour) are automatically marked `completed` by the 5-minute interval job in `server/index.ts`.

### Stale Session Cleanup

```
Cleaned up N stale trivia game sessions
```

This message appears in `logs/app.log` whenever the cleanup job expires at least one session. Silence here is also normal (no stale sessions found).

### Trivia Health Endpoint

```
GET /api/health/trivia
```

Returns JSON with `status` (`healthy` / `degraded` / `unhealthy`), `questionCount`, per-interest `coverage` map, and an `emptyInterests` array. See [01_daily_operations.md](01_daily_operations.md) for the response reference table.

---

## SupportBot

### Initialization (`server/initializeSupportbot.ts`)

`initializeSupportbot()` runs immediately after `initializeTriviabot()` in the startup sequence. The flow mirrors TriviaBot:

1. Look up username `SupportBot`.
2. If the user exists, ensure it is in `bot_users` with `botType: 'supportbot'`.
3. If the user does not exist, create it (no location, all interests, `bottts`-style avatar, bio: *"I help with questions, bug reports, and feature requests! Type 'help' to get started."*).
4. Call `seedSupportFaqs()`, which adds every stock answer whose question is not in the table yet.

Unlike TriviaBot, a missing FAQ database does **not** cause a hard startup failure — the bot can still respond to `help`, `faq`, `bug:`, and `feature:` commands even with an empty FAQ table.

### FAQ Dataset (`server/seedSupportFaqs.ts`)

`FAQ_ENTRIES` holds **50 stock answers** (six of them in Bengali) in the six topics of the FAQ menu. `seedSupportFaqs()` runs at every boot and adds the ones whose question is missing, so a new answer reaches an existing database with the next deploy.

| Category | Answers | About |
|---|---|---|
| account | 9 | creating an account, signing in on a new device, signing out, emails that do not arrive, passwords, the profile, first-day limits, deletion and export |
| features | 16 | people nearby, interests, posts, TriviaBot and its commands, duels, ranked play and Beans, friends, badges, ratings, deleting a chat, what can be sent, Pro and Ghost Mode |
| safety | 5 | underage accounts and pauses, threats, what happens after a report, limits and bans with appeals, the minimum age |
| privacy | 5 | privacy in general, ignoring and reporting, who can message you, online status, what others see of your location |
| technical | 4 | the app does not load, messages do not send, an expired session, notifications |
| general | 4 | community guidelines, contacting a person, cost and who runs the service, other servers |

**The answers state product facts** (limits, labels, where a switch is), each checked against the code when it was written. `tests/integration/supportFaqs.test.ts` pins the numbers the answers quote for duels, badges, first-day limits and friends, so a changed default fails there. Labels and screens are not pinned: when one changes, change the answer.

**Answers that describe a temporary state.** Change them when the state changes:

- "How do ranked trivia duels and Beans work?" says device verification is not switched on (true while `PLAY_INTEGRITY_SA_JSON` and `APP_ATTEST_APP_ID` are unset).
- "How do I turn notifications on or off?" says the website notifies only while a tab is open (true while web push is not configured).
- "What are Pro and Ghost Mode?" says neither can be switched on (true while no client has a control for them).
- "How do I get my account back on a new phone or browser?" sends app users to "Send Magic Link" only.
- "Can others see when I'm online?" says the website has no switch.

**The stock set is written for coffeeshop.chat**: it names that service's mail addresses and policies. Someone running their own server changes the entries with `PATCH /api/admin/support/faqs/:id`; an entry an admin has rewritten or switched off is never overwritten.

**Matching** (`server/supportSearch.ts#rankFaqs`, pure). A keyword of the entry found in the message as whole words nominates it (10 points for one word, 24 for several); words shared with the entry's question add 5 each; words of the answer only break ties. Filler words are dropped first, so a keyword such as "sign in" counts as "sign". When adding an answer, run the set test: every question must find its own answer, and the listed phrasings must keep finding theirs. A question typed word for word as listed always finds its own answer.

**Bengali** (since 2027-01-02). `wantsBengali()` is true for Bengali script and for Banglish (a list of common Banglish words that are not English ones). Such a question looks at the entries whose question is in Bengali; if none fits, at the English ones (a Banglish question often names its topic in English); if none fits there either, the reply is a Bengali "I don't know" with the operator's contact. An English question never gets a Bengali entry, so Bengali entries may carry English and Banglish keywords. Common Bengali endings are taken off before comparing (শহরের → শহর). A question about a threat or a child finds its own Bengali answer before the general one on blocking and reporting; the tests pin that and the labels those answers quote from the report forms. Keep keywords specific: with "switch" or "dhaka" alone, "switch to dark mode" and "who is in dhaka" got the city answer.

### SupportBot Commands Reference

All commands are case-insensitive.

| Command | Behaviour |
|---|---|
| `help` / `?` | Displays the available command list |
| `faq` / `faqs` | Lists the FAQ topics (account, features, safety, privacy, technical, general) |
| a topic name, e.g. `safety` | Lists that topic's questions; typing one of them shows its answer |
| `report bug: <description>` | Creates a bug report (min 10 characters). Aliases: `bug: <description>` |
| `request feature: <description>` | Creates a feature request (min 10 characters). Aliases: `feature: <description>` |
| Any other message | FAQ keyword search; returns best match or a "not found" reply with suggestions, in Bengali when the question was |

### Bug Reports

When a user sends `report bug: <description>` or `bug: <description>`:

1. The description is sanitized (max 5,000 characters) and saved via `storage.createBugReport({ userId, description })`.
2. The bot replies with a confirmation and a short report ID (first 8 characters of the UUID).
3. Minimum description length: **10 characters**.

Bug reports are stored in the database and visible to admins at:

```
GET  /api/admin/support/bug-reports
PATCH /api/admin/support/bug-reports/:id
```

### Feature Requests

Same flow as bug reports. Command: `request feature: <description>` or `feature: <description>`.

Feature requests are stored and visible at:

```
GET  /api/admin/support/feature-requests
PATCH /api/admin/support/feature-requests/:id
```

Both endpoints require admin authentication (`requireAdmin` middleware) and CSRF protection on PATCH.

### FAQ Search

Any message that does not match a named command is routed to `storage.searchFaqs(userMessage)`. If one or more FAQ entries match, the best match is returned with a tip to type `faq` or `help`. If no match is found, the bot responds with a friendly no-match message listing available commands. When the server names an operator contact (admin panel, Joining tab, "Server"), that message ends with "To reach a person: …", so nobody is left without a way to a human.

**Unanswered questions are counted** (`server/supportCounts.ts`). Each message that reaches the search adds one to `asked`, and one to `unanswered` when nothing matched. The two numbers and the day counting began live in the `server_settings` row `supportbot_question_counts`; the text of the question and the account are not kept there. Commands, bug reports and feature requests are not questions. Read the numbers with:

```
GET /api/admin/support/question-counts   →   { "asked": 120, "unanswered": 14, "since": "2027-01-07" }
```

A high share of unanswered questions means the stock set misses what people ask.

Staff with the `support` permission see the same numbers in the admin panel's **SupportBot** tab (`client/src/components/admin/SupportBotCounts.tsx`, rules in `client/src/lib/supportCounts.ts`): the two totals, the day counting began, and the share without an answer once at least 20 questions were asked. From a share of 25% the tab adds one line saying that the stored answers miss what people ask. The numbers are read each time the tab is opened; there is no chart and no list, because neither a history nor the questions are kept.

### Accessing SupportBot Reports in the Admin Panel

1. Sign in at `/admin`.
2. Bug reports: look for the **Support / Bug Reports** section.
3. Feature requests: look for the **Support / Feature Requests** section.
4. Use the PATCH endpoints (or the UI) to update status (e.g., mark as reviewed, in-progress, resolved).

---

## Shared Bot Behaviour

**Replies do not need a live connection.** The app sends over HTTP, also while its WebSocket is down. The bot answers and saves its reply either way; without a connection the app loads the chat again to show it. Until 2026-12-31 such a message was saved and then ignored, so a bug report sent at that moment was never filed.

**Commands** are read by `server/botCommands.ts` (pure, `tests/unit/botCommands.test.ts`; both bots end to end in `tests/integration/botChats.test.ts`):

- During a trivia game, `restart` starts a new game and `play …`, `start` or `yes` say that a game is running. They used to be marked as wrong answers. A message that is one of the offered answers is always an answer, and a number counts as a place only on its own ("2 Fast 2 Furious" is not option 2).
- The website and the app keep a question open after commands that do not answer it (`activeTriviaIndex` in `client/src/components/chat/TriviaTicket.tsx` and `mobile/src/utils/triviaTicket.ts`). A new command of that kind goes into both.
- SupportBot answers must never recommend signing out, clearing cookies or deleting the app as a fix: an account without an email is lost for good.

**Changing a stock FAQ answer:** the seeder only adds missing questions. Put the old text in `FAQ_ANSWERS_SHIPPED_BEFORE` (`server/seedSupportFaqs.ts`) so existing databases get the new one; an answer an admin has rewritten is left alone.

- Both bots set `latitude: null`, `longitude: null`, `country: null`, `city: null` — they have no location and are matched to every user regardless of geography.
- Both bots receive all interests (`INTERESTS` from `@shared/schema`) so they appear in every user's chat list.
- Bot users are identified via the `bot_users` table. The `storage.isBotUser()` / `storage.getBotUser()` functions gate bot-specific dispatch logic in the WebSocket handler.
- If a bot user record is accidentally deleted from the database, restarting the server recreates it automatically.
