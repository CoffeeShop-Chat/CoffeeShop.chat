# Glossary

Domain-specific terms used across the GeoWhisper codebase and handbook. One-line definitions are given here; follow the cross-links for deeper context.

---

## A

**Anonymous session**
A user account that carries no mandatory real-world identity. Users are identified by a server-issued session token (stored in an httpOnly cookie) rather than by email or social login. Usernames are auto-generated at account creation. See [Authentication and Authorization](../08_security/03_authentication_and_authorization.md).

---

## B

**Ban**
An admin action that prevents a user from connecting to the WebSocket or calling authenticated API endpoints. Bans can be temporary (with an `expiresAt` timestamp) or permanent. Banned users receive a `403` response with a human-readable reason. Contrast with *ignore* (user-side) and *report* (initiates review). See [Moderation Workflow](../07_business_process/01_moderation_workflow.md).

---

## C

**CSRF token**
A short-lived, server-generated token returned by `GET /api/auth/csrf-token` and required as an `X-CSRF-Token` header on state-changing requests. Guards against cross-site request forgery. Implemented in `server/security.ts`. See [Security Baseline](../08_security/01_security_baseline.md).

---

## G

**Global feed**
Posts from all active users across every location, served by `GET /api/posts/global`. Visible to all authenticated users regardless of whether they have set a location.

**GPS mode** — see *location mode*.

---

## I

**Ignore**
A user-side action that makes both parties invisible to each other in the active-users list, the local feed, and chat. Neither user sees the other's posts or can initiate a new chat. Ignore is symmetric and reversible. Contrast with *report* (sends a record to the moderation queue) and *ban* (admin-only, account-level).

**Interest matching**
The sub-component of the matching algorithm that awards points when two users share a directly listed interest (`+10` per direct match) or a graph-adjacent interest (variable weight `1–3`). See `server/matchService.ts` and `shared/matchConfig.ts`. Related: *match score*.

---

## L

**Local feed**
Posts from users within approximately 50 km of the current user (GPS radius) or from the same city/country (city mode), served by `GET /api/posts/local`. Posts from ignored users are filtered out. See [Feature Overview](../00_overview/03_feature_overview.md).

**Location mode**
One of three ways a user can establish their position for matching and feed filtering:

| Mode | How it works |
|---|---|
| **GPS** | Browser/device coordinates, rounded to ~111 m precision before storage. |
| **Custom city** | User selects a city from a known list; the server assigns that city's approximate coordinates (spoofed GPS). |
| **Without location** | No coordinates stored; user appears only in the global feed and global active-users list. |

---

## M

**Magic link**
A one-time, time-limited URL sent to a user's verified email address. Clicking it authenticates the user without requiring a password. Implemented in `server/emailService.ts` and `server/routes.ts` (`POST /api/auth/magic-link`). See [Authentication and Authorization](../08_security/03_authentication_and_authorization.md).

**Match score**
A numeric ranking assigned to every candidate user when building a user's active-users list. It is the sum of: interest match score + gender preference score + age preference score. Candidates are sorted descending by this composite score, then by recency of activity. Implemented in `server/matchService.ts`. Related: *interest matching*.

**Matching algorithm**
The full pipeline that selects and ranks the users shown in the Active Users tab. Steps: (1) retrieve users within the geographic scope (city, GPS radius, or global); (2) filter out ignored users; (3) score each candidate using `scoreAndRankMatches`; (4) inject bot users (TriviaBot at index 0, SupportBot at index 1) into the ranked list. See `server/matchService.ts` and [Feature Overview](../00_overview/03_feature_overview.md).

**Moderation queue**
The admin-side view of pending post reports, accessible via the admin panel (`/admin`). Implemented as the `PostReportsQueue` component (`client/src/components/admin/PostReportsQueue.tsx`). Admins can view reported posts, dismiss reports, or take action on the offending account. See [Moderation Workflow](../07_business_process/01_moderation_workflow.md).

---

## P

**Pseudonymized IP**
The client's IP address after being run through a keyed HMAC-SHA256 hash by the `ipPseudonymizationMiddleware` (server/ipPseudonymization.ts). The raw IP is never logged or stored; only the hash is recorded. This satisfies GDPR-style data-minimisation requirements. See [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md).

---

## R

**Report**
A user-initiated action that stores a structured complaint about another user in the `userReports` database table. Reports include a reason category and optional notes. Reports do not automatically restrict the reported account; they surface in the admin moderation queue for human review. Contrast with *ignore* (immediate mutual invisibility) and *ban* (admin-applied account restriction). See [Moderation Workflow](../07_business_process/01_moderation_workflow.md).

---

## S

**SupportBot**
A server-side bot account always injected at index 1 in the Active Users list. Handles help queries, FAQ responses, and in-app bug reports (via `report bug: <description>` command). Implemented in `server/routes.ts` (`handleSupportBotMessage`). See [Bot Operations](../05_operations/05_bot_operations.md).

---

## T

**TriviaBot**
A server-side bot account always injected at index 0 in the Active Users list. Hosts interactive trivia games over the chat interface. Commands include `start`, `play`, `help`, and difficulty modifiers. Sends a welcome message to each user on first login. Implemented in `server/triviaGameEngine.ts` and `server/routes.ts` (`handleTriviaBotMessage`). See [Bot Operations](../05_operations/05_bot_operations.md).
