# Claude Design Prompt — SupportBot question counts (admin panel, web)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of one
> small piece of the admin panel. It continues the existing Café Quotidien export and the
> implemented admin screens.
>
> **Status (2027-01-02):** asked for by the founder on 2027-01-02, designed the same day on
> the canvas "SupportBot question counts (admin panel)" (light and dark, 1,280 px and
> 360 px) and approved by the founder that day. **Implemented:** the SupportBot tab
> (`client/src/components/admin/SupportBotCounts.tsx`, rules in
> `client/src/lib/supportCounts.ts`). Decisions taken in the design: a tab of its own after
> Features; the share is shown from 20 questions on; from 25% one warn-toned line appears;
> no refresh control. The line reads "A quarter or more had no answer", because it
> appears from exactly 25%.

## Why this exists

Since 31 December 2026 the server counts two things about SupportBot: how many questions it
was asked, and how many of them it had no answer for. A high share without an answer means
the stored answers miss what people ask, and that is the signal for writing more of them.

Today the two numbers can only be read with a request made by hand. No screen shows them,
so nobody on staff sees them.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do
not restyle anything that exists, and do not introduce new tokens, fonts or components
beyond what the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.
- Admin pieces to reuse exactly:
  - the **tab row** of the admin panel (tabs wrap onto several lines; some carry an icon
    and some a small count);
  - the **card** that holds each tab's content (one card, 24 px padding);
  - the **tab header** used by Bug Reports and Features: a mono uppercase eyebrow in the
    crema text colour (`—— bug reports ——`), under it the title in the display font
    (`Bug Reports`) with an optional number beside it in mono, muted;
  - the **empty box** (`All quiet here`, with a mono uppercase line under it);
  - the **loading line** (`Loading…`, mono, uppercase, muted, centred);
  - the outlined small button.

### The engineering reality you're designing within
- One request returns exactly three values:
  - **asked**: a whole number, 0 or more;
  - **unanswered**: a whole number, 0 or more, never larger than *asked*;
  - **since**: the day counting began (a date, no time), or nothing while no question has
    been counted yet.
- They are **totals since that day**. There is no history: no number per day or per week,
  no "last 7 days", no earlier value to compare with. A chart or a trend cannot be drawn
  from this, so do not design one.
- **The questions themselves are not kept**, and neither is who asked. This is on purpose
  (privacy). There is no list of "what people asked" and there will not be one.
- What counts as a question: every message to SupportBot that is not one of its commands
  (`help`, `faq`, filing a bug report, filing a feature request). *Unanswered* means no
  stored answer matched; the person then got the bot's "no answer" reply, which names a
  way to reach a human.
- The reading that matters is the **share without an answer** (unanswered ÷ asked).
  Engineering can show it as a whole percentage. With *asked* = 0 there is no share. With
  very few questions the share says little (1 of 3 is 33%).
- The numbers are as of the moment the tab was opened. They do not update by themselves.
  Engineering can add a "refresh" control if the design wants one.
- Sizes to design for: today the numbers are single digits; after the public opening they
  can reach tens of thousands.
- Who sees it: staff with the **support** permission, the same people who see the
  **Bug Reports** and **Features** tabs. Those two also come from SupportBot: people file
  bug reports and feature requests by writing to it.
- There is **no reset** of the counters in the panel, and **no screen for editing
  SupportBot's answers** in the panel either. This prompt asks for neither.
- The admin panel is one wide page on a desktop (content up to about 1,280 px) and is also
  used on a phone (360 px).

### STAY ON LINE: design ONLY these, light and dark, at 1,280 px and at 360 px

1. **Where it lives.** Choose one and say why:
   a tab of its own beside Bug Reports and Features; a strip at the top of one of those
   two tabs; or another place in the panel. The tab row already holds up to twenty tabs.
2. **Ordinary numbers:** asked 120, without an answer 14 (12%), counting since
   7 January 2027.
3. **Large numbers:** asked 12,480, without an answer 2,371 (19%).
4. **A high share:** asked 40, without an answer 22 (55%). Decide whether the screen says
   anything more than the numbers here, for example one calm line that the stored answers
   miss what people ask. If it does, use the existing warn tone, not an alarm.
5. **Very few questions:** asked 3, without an answer 1. Decide whether the percentage is
   shown, shown muted, or left out below some number of questions.
6. **Nothing counted yet:** asked 0, no start day.
7. **Loading**, and **could not load** with a way to try again.
8. **The one explanatory line**: what is counted, and that the questions themselves and
   the people who asked are not kept.

Decide whether a "refresh" control is wanted. Engineering leans towards none: the tab
loads the numbers each time it is opened.

### Wording
Use "people", never "users". Use "questions", not "queries" or "messages". Suggested
labels: **Questions asked**, **Without an answer**, **Counting since 7 January 2027**;
title **SupportBot**; eyebrow `—— supportbot ——`. Change these if a clearer plain-English
set exists. The explanatory line must say plainly that the questions are not stored.

### Do NOT
- No chart, sparkline, trend arrow or "compared with last week".
- No list of questions, no usernames, no avatars.
- No reset button, no export, no date picker.
- No screen for editing SupportBot's answers.
- No new colours, fonts, icons outside the set already used in the admin panel, or
  components.
- No change to the Bug Reports or Features tabs beyond what the chosen placement needs.

### Data contract (use these real values; don't invent fields)

| Field | Values |
| --- | --- |
| Questions asked | whole number, 0 or more |
| Without an answer | whole number, 0 to *asked* |
| Share without an answer | whole percentage, 0 to 100; absent while *asked* is 0 |
| Counting since | a date (day, month, year); absent while nothing was counted |
| State | loading, loaded, could not load |

There is no per-day figure, no text of any question, no account, and no time of the last
question.

### Deliverables
- The states above, light + dark, at 1,280 px and at 360 px, each shown in place in the
  admin panel.
- Your decision on placement, on the percentage for very few questions, on the extra line
  for a high share (with the share from which it appears, if you recommend one), and on a
  refresh control, each with the reason.
- Measurements: spacing, text styles and number styles, all named from the existing token
  sheets.
- A token note confirming that no new token was introduced.

---

## For engineering (not part of the prompt)

- The numbers exist: `GET /api/admin/support/question-counts` →
  `{ asked, unanswered, since }`, `support` permission (`server/supportCounts.ts`,
  `docs/05_operations/05_bot_operations.md`). No server change is needed for the states
  above.
- The screen is `client/src/components/admin/SupportBotCounts.tsx`, wired into
  `client/src/pages/admin.tsx` behind `can("support")`; its rules are in
  `client/src/lib/supportCounts.ts` and pinned by `tests/unit/supportCountsWeb.test.ts`.
- The two numbers in the rules (share from 20 questions, "high" from 25%) were proposed by
  the design and approved with it.
