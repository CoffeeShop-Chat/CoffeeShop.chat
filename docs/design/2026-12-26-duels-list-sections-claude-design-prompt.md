# Claude Design Prompt — Duels list in two sections (web + mobile)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of one
> part of one screen. It continues the existing Café Quotidien export and the implemented
> Duels screens.

## Why this exists

The Duels page lists a person's 50 most recent duels under the heading **"Active duels"**,
with the list's length beside it. The list holds every state: duels waiting for you, duels
waiting for the other player, and duels that ended or expired. On 26 December 2026 a phone
showed "Active duels · 1" above a single duel marked "You lost". The heading is untrue, and
a duel that needs your turn can sit below a pile of finished ones.

The founder chose to split the list into what is still open and what is over.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do
not restyle anything that exists, and do not introduce new tokens, fonts or components
beyond what the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, stamped avatars, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- The implemented Duels hub ("The duelling table."): rating card, the terracotta
  **Find a duel** button, the outlined **Play DuelBot** button, a section heading
  (mono uppercase label, hairline, count), and the list card with one row per duel.
  Reuse these exactly: the section heading, the row, the status chip, the `BOT` stamp,
  the small **Play** button, and the dashed empty box.

### The engineering reality you're designing within
- One request returns up to 50 duels, newest first. Each has a state:

  | State | Meaning | Row today |
  | --- | --- | --- |
  | `your-turn` | you have not played your run | terracotta **Play** button |
  | `waiting` | you played, the other player has not | chip `Waiting` |
  | `won` / `lost` / `draw` | finished | chip `You won` / `You lost` / `Draw` |
  | `expired` | time ran out | chip `Expired` |

- **Open** = `your-turn` and `waiting`. **Finished** = `won`, `lost`, `draw`, `expired`.
- A row shows: stamped avatar, opponent name (`DuelBot` carries the `BOT` stamp), one mono
  line, and the Play button or the chip. The mono line differs slightly between web
  (a sentence, e.g. `Your turn · FreeLion80 challenged you`) and app (scores and a tag,
  e.g. `700 · 840 · casual`). Keep each platform's line as it is.
- There is no paging and no "load more". The finished section can hold up to 50 rows.
- A person can have none open and some finished, some open and none finished, both, or
  neither.
- The outlined **Play DuelBot** button sits above the list whenever the person has any
  duel at all (added 26 December 2026); in the "no duels at all" state it sits inside the
  dashed empty box, as today.

### STAY ON LINE: design ONLY the list area, light and dark, at ~360 px width

1. **Both sections**: open duels first, finished below. Each with its own heading and
   count. Within "open", say whether `your-turn` rows come before `waiting` rows.
2. **Only finished** (the 26 December case): what stands where the open section would be.
   One quiet line, or nothing at all? It must not look like an error.
3. **Only open**: no finished section, or an empty one?
4. **Neither** (a new account): the existing dashed empty box with **Play DuelBot**,
   unchanged. Show it for completeness.
5. **A long finished section**: 12 or more rows. Say whether it is shown whole, or folded
   after a few rows behind a plain "Show all" row.

Give the two headings their wording. Engineering's working names are **"In play"** and
**"Finished"**; change them if the system has a better pair. The word "active" must not
head a list that contains finished duels.

Show each state inside the Duels hub, below the rating card, the two buttons and the
existing sentence about ranked duels, so the spacing between them is clear.

### Explicitly OUT OF SCOPE
- The rating card, the Find a duel and Play DuelBot buttons, and the sentence between them.
- The duel itself: matchmaking, challenge preview, questions, timer, results.
- The row's contents and the status chips' wording and colours.
- The tab bar and its badge.
- Filters, search, sorting controls, paging, swipe actions, deleting a duel.
- New illustrations or motion.

### Data contract (use these real values; don't invent fields)

| Field | Values |
| --- | --- |
| Opponent | a username up to 30 characters (e.g. `FierceRabbit95`), or `DuelBot` |
| State | `your-turn`, `waiting`, `won`, `lost`, `draw`, `expired` |
| Your score | a whole number, e.g. `700`; shown as `—` while it is your turn |
| Opponent's score | a whole number once the duel is over; `—` before that |
| Tag | `practice`, `casual`, `rated`, `rated · +12`, `your run is in`, `they're waiting`, `your challenge`, `challenged you` |
| Counts | open: 0–50; finished: 0–50; together at most 50 |

There is no date on a row today, no location, no online state and no Pro badge.

### Deliverables
- The five states above, light + dark, at ~360 px, each shown in place on the Duels hub.
- The two headings' wording, and the order of rows inside each section.
- Spacing between the buttons, the first heading, the two sections and the page end, all
  named from the existing token sheets.
- Your decision for a long finished section (whole or folded), with the reason.
- A token note confirming that no new token was introduced.
