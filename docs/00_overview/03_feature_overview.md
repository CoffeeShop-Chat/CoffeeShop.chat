# Feature Overview

This page provides a one-section-per-feature summary of everything GeoWhisper currently ships. Each section links to deeper documentation where available.

---

## Anonymous Onboarding

New users land on the app without creating a traditional account. A single `POST /api/users/anonymous` call (in `server/routes.ts`) generates a random handle (adjective + noun + two-digit number, e.g., `BraveOwl42`) and a DiceBear avatar URL, inserts a row in the `users` table, creates an `anonymous_sessions` token, and sets a `sessionToken` httpOnly cookie. No email or password is required at this stage; users are active immediately. An optional email link step is available later in the profile tab for account recovery.

See: [Backend](../01_development/03_backend.md) · [Authentication and Authorization](../08_security/03_authentication_and_authorization.md)

---

## Joining Rules

A server owner chooses who may create an account, in the admin panel's **Joining** tab: anyone, people with an invitation code, people who are near a venue, or either of the last two. "Nearby" is checked once, at sign-up, against a venue location and radius (200 m – 100 km) the owner sets; people who join that way stay members after they leave. A device location can be faked, so the nearby rule is a convenience for real visitors, not access control. coffeeshop.chat itself uses invitation codes. **Web and mobile:** the web client supports all four rules. The Android app supports all four rules. On iOS the location check is wired (`mobile/ios/Podfile` compiles in the `LocationWhenInUse` and `LocationAccuracy` handlers of `react-native-permissions`; `mobile/ios/CoffeeShopMobile/Info.plist` carries the two usage strings; "Precise: Off" is handled like Android's Approximate) and was run on the iOS simulator on 2026-12-02 with location pre-granted or revoked: inside the radius, outside it and permission refused all behave. **Not yet seen by anyone:** the system location prompt itself, the "Precise: Off" path, and a physical iPhone. An iOS build cannot launch without a `GoogleService-Info.plist` in the app bundle (not in the repo and not yet a member of the Xcode target). App versions 1.3 and earlier still understand only "code required or not": on a `nearby` server they stop at the code screen, where every code is reported invalid, and on a `nearby_or_code` server they can join with a code only.

## Location Modes

Location is the central organizing principle of GeoWhisper. Three modes are supported and stored as `latitude`/`longitude` real columns on `users` in `shared/schema.ts`:

- **GPS mode** — the browser Geolocation API supplies coordinates; the server rounds them to `0.001°` (~111 m) via `roundCoordinate()` in `server/routes.ts` before storing.
- **Custom city mode** — the user selects a country and city from the `LOCATIONS` constant in `shared/schema.ts`; the server maps the selection to canonical coordinates from `CITY_COORDINATES`.
- **No-location mode** — the user skips location entirely and has access only to the global feed and global active-user list.

See: [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md)

---

## Active Users and Interest Matching

`GET /api/users/active` returns people near the viewer who were active in the last hour. The order changes daily, and a quiet area is widened with people from further away ("Also around"). Distances are shown as broad ranges. See [People list](../01_development/06_api_and_websocket.md#people-list).

See: [API and WebSocket](../01_development/06_api_and_websocket.md)

---

## Real-Time Private Chat

Direct messages are delivered over a persistent WebSocket connection at path `/ws`, established in `server/routes.ts` using the `ws@8` library. When a message is sent, it is written to the `messages` table first (sender/receiver UUIDs, content, `isRead`, `createdAt`) and then fanned out to the recipient's live socket if they are connected. The web client stores the connection in a TanStack Query cache and updates unread counts reactively. Conversations are organized in the `ChatTab` component (`client/src/components/chat/ChatTab.tsx`).

**Who you are talking to (2026-12-25).** In the app, the chat window's header shows the other person's avatar, name, online dot and one line of facts (age range, gender, match). A new conversation opens with their whole card, and a tap on the header opens the card as a sheet with the usual actions. It shows exactly what the Discover card shows, and still works when the person is no longer listed there. Bots show their stamp and what they do.

**Replying to one message (2026-12-25).** In a chat with a person, a message can answer one particular earlier message: swipe a bubble to the right or press and hold it in the app, or use the reply button beside it on the website. The reply shows one line of the original at its top, and a tap on that quote goes to the original. The quote is built by the server from the stored message, so nobody can attribute words to someone who did not write them. Not offered in bot chats or paused conversations.

See: [API and WebSocket](../01_development/06_api_and_websocket.md)

---

## Local and Global Feed

Users post short items (max 200 characters) to a public feed. Posts are stored in the `posts` table with optional GPS coordinates. Two feed modes exist:

- **Local feed** — PostGIS `ST_DWithin` returns posts near the user's location. Requires PostGIS to be enabled on the database (`db/migrations/enable_postgis.sql`).
- **Global feed** — All posts, sorted reverse-chronologically, visible to any user regardless of location.

Posts support threaded comments via the `postComments` table (cascade-deleted when the parent post is removed). The `FeedTab` component (`client/src/components/feed/FeedTab.tsx`) handles rendering and submission. Post content limits are enforced on both client and server.

See: [API and WebSocket](../01_development/06_api_and_websocket.md)

---

## Star Ratings

After chatting with another user, either party may rate the experience on a 1–5 star scale. Ratings are stored in `userRatings` with two uniqueness constraints — one on `(ipAddress, ratedUserId)` and one on `(conversationPartnerId, raterId, ratedUserId)` — preventing duplicate submissions from the same IP or from the same conversation. Rolling averages are maintained in `users.averageRating` and `users.ratingCount` for display in profile cards. The interactive rating control lives in `client/src/components/clickable-star-rating.tsx`.

In the app, "Rate" in a person's sheet (from Discover or from the chat header) opens one rating dialog on Android and iPhone alike; someone you have not chatted with yet is told so instead of being offered stars.

See: [Moderation Workflow](../07_business_process/01_moderation_workflow.md)

---

## Reports and Ignore

Direct messages are open by default. Turn off **Allow new direct messages** in the web profile or mobile privacy settings to accept replies only from people you have messaged. Deleting the conversation removes this permission when it removes the message history. A private check-in on directed language offers a personal block, a seven-day prompt mute or a report. Neither party can impose an account ban.

Any user may report another user or a post at any time.

- **User reports** — stored in `userReports` with an array of structured reasons and optional free-text. The `UserReportDialog` component (`client/src/components/user-report-dialog.tsx`) handles submission.
- **Post reports** — stored in `postReports` via `PostReportDialog` (`client/src/components/feed/PostReportDialog.tsx`).
- **Ignore** — adds a row to `ignoredUsers`; ignored users are filtered out of feeds, the active-user list and the chat list server-side. An ignore is lifted from the list of ignored people: Settings → **Ignored people** in the app, and Profile → Privacy → **Ignored people** on the web (`/ignored`, since 2026-12-27; before that the web had no way back, because the ignored person had left every screen that carried the menu). Lifting an ignore does not restore a friendship that the ignore ended.

All reports land in the admin moderation queue with status `pending`. Rate limiting (`reportLimiter` in `server/security.ts`) prevents report-flooding: 10 reports per account per hour. Reporters can explicitly choose to block the user as well. Pending repeat reports can add evidence to the existing case.

See: [Moderation Workflow](../07_business_process/01_moderation_workflow.md)

---

## TriviaBot

TriviaBot is a chat-native bot initialized by `server/initializeTriviabot.ts` at server startup. It uses `server/triviaGameEngine.ts` to conduct adaptive multiple-choice trivia. Key mechanics:

- Questions are drawn from the `triviaQuestions` table, organized by the 15-category `INTERESTS` constant and three difficulties: `easy`, `medium`, `hard`.
- Difficulty adapts based on correct-answer streaks (tracked in `triviaGameSessions`).
- Per-session state (score, streak, current question) is persisted in `triviaGameSessions` and `triviaAnswers`.
- Only an offered answer counts: its number (also in Bengali digits) or its text. Anything else gets a short hint and the same question again, and changes neither score nor difficulty (since 2027-01-02).
- Stale sessions (inactive > `TRIVIA_SESSION_IDLE_HOURS`, default 24h) are automatically marked `status='expired'` by a 5-minute cleanup loop in `server/index.ts`, so an answer that arrives hours after the question is still scored against the live session. Answering a round the sweep already expired returns an explanatory "that round expired" reply (rounds the user ended themselves get the generic welcome prompt).
- Questions are seeded with `npm run seed:trivia` or fetched from external trivia APIs with `npm run fetch:trivia`. The pool can also be expanded with AI-generated questions produced by the Phase 2 local pipeline (`generate:trivia:ai`), which uses the Claude and Codex CLIs to cross-verify candidates and tier them into auto-published (high-confidence consensus) or admin-review (borderline) batches before import.

See: [Backend](../01_development/03_backend.md)

---

## SupportBot

SupportBot is a second in-chat bot initialized by `server/initializeSupportbot.ts`. It provides user support without leaving the app:

- **FAQ matching** — keyword search across `supportFaqEntries`, organized by categories: `account`, `features`, `safety`, `privacy`, `technical`, `general`. Typing a category lists its questions. A question in Bengali script or in Banglish gets a Bengali answer where one exists (changing city, posting, blocking and reporting, threats, a suspected minor, TriviaBot), otherwise an English one on that topic, otherwise a Bengali "I don't know" with the operator's contact (`server/supportSearch.ts`).
- **Bug reports** — users can file a bug report in chat; with or without a colon (`report bug: …`, `Report a bug …`); the entry lands in `supportBugReports` with statuses `pending` / `in_progress` / `resolved` / `dismissed`.
- **Feature requests** — tracked in `supportFeatureRequests` with vote counts and admin review states.

FAQ entries are seeded with `server/seedSupportFaqs.ts`.

See: [Backend](../01_development/03_backend.md)

---

## Admin Moderation

[Optional AI observation](../06_analytics/03_moderation_observation.md) compares local model predictions with staff assessments on closed cases. Super admins can review aggregate disagreements by category and language. Model predictions never change account access.

Urgent cases include suspected underage access. Clear age disclosures and certain exploitation or grooming signals can pause account access and withhold a submission before publication. Only a moderator can confirm a permanent ban. [Moderation readiness](../08_security/06_moderation_readiness.md) covers examples and limitations.

A separate admin interface (React pages under `client/src/pages/admin.tsx`, `adminLogin.tsx`, etc.) gives designated moderators and super admins control over the platform:

- **User report queue** — review, dismiss, or act on `userReports`.
- **Post report queue** — review, dismiss, or delete reported posts from `postReports` (`client/src/components/admin/PostReportsQueue.tsx`).
- **User management** — ban/unban users (rows in `bannedUsers`), delete accounts.
- **Post management** — delete any post.
- **Audit log** — every action is written to `adminActionLogs` with admin ID, action type, target, and hashed IP.

Admin accounts live in the `admins` table with roles `super_admin` or `moderator`. Sessions are stored in `adminSessions` (24-hour TTL) and are separate from regular user sessions. Admin setup is documented in `ADMIN_SETUP.md` in the repo root.

See: [Moderation Workflow](../07_business_process/01_moderation_workflow.md) · [User and Admin Management](../07_business_process/02_user_and_admin_management.md)

---

## Email Authentication and Account Recovery

Users can link an email to their anonymous account at any time via the profile tab. Once linked, three authentication paths become available:

- **Password login** — credentials stored (bcrypt-hashed) in `userCredentials.passwordHash`.
- **Magic link** — a one-time token is emailed (`magicLinkTokens` table), valid for a short window; claimed via `client/src/pages/magicLink.tsx`.
- **Password reset** — token-based flow; reset page at `client/src/pages/passwordReset.tsx`. Completing a reset invalidates the user's existing sessions.

Email delivery uses Nodemailer backed by Resend (`server/emailService.ts`). Account lockout after repeated failed logins is tracked in `userCredentials.failedLoginAttempts` and `lockedUntil`.

See: [Authentication and Authorization](../08_security/03_authentication_and_authorization.md)

---

## Privacy Policy and GDPR Self-Serve

A standalone Privacy Policy is served at `/privacy`. Users can exercise their GDPR data rights without contacting support:

- **Data export** — `GET /api/users/me/export` returns the user's personal data for portability/access requests.
- **Account erasure** — `DELETE /api/users/me` deletes the account and its associated data (right-to-erasure).

See: [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md)

---

## Push Notifications

The mobile app registers FCM device tokens on login; tokens are stored in `deviceTokens` (platform: `android` or `ios`). Server-side delivery uses `firebase-admin@13` in `server/notificationService.ts`. The web client does not currently implement push notifications.

See: [Mobile App](../01_development/05_mobile_app.md)

---

## Pro Tier (Phase 1 — In Progress)

A subscription tier (`tier` column on `users`, values `'free'` | `'pro'`) is being introduced to support premium features. Phase 1 ships the entitlement model and the first Pro-gated feature:

- **Entitlement model** — `users.tier`, `users.proExpiresAt`, and `users.ghostMode` columns added to the schema. `server/entitlements.ts#isPro()` is the single gate: `tier === 'pro'` AND `proExpiresAt` is in the future (or null). `getUserBySessionToken` lazily resets a lapsed Pro back to `'free'` on load.
- **Admin grant/revoke** — `POST /api/admin/users/:id/pro` (grant, body `{ days }`) and `DELETE /api/admin/users/:id/pro` (revoke) serve as the Phase-1 billing stand-in for testing before a payment flow exists.
- **Ghost Mode** — Pro users can toggle `POST /api/users/me/ghost-mode` to hide themselves from discovery. See [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md) for the consent model and anti-stalking invariants.
- **Location distance grid-snapping** — `server/locationPrivacy.ts#snapCoord()` quantizes returned discovery distances to a ~1.1 km grid, defeating trilateration. See [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md). Clients get only a broad range (`distanceBand()`).

The Beans economy that funds Pro is **earn-only**: Beans come from attested human duels in the mobile apps and are never sold (the project takes no revenue; the purchase flow was removed 2026-11-29). Pro costs 10 / 300 / 3,600 Beans for a day / month / year. See [Roadmap](./04_roadmap.md).

See: [API and WebSocket](../01_development/06_api_and_websocket.md) · [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md)
