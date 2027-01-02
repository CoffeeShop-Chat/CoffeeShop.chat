# Claude Design Prompt — Duel result with its buttons in reach (mobile)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of one
> existing screen: the result of a trivia duel in the app. It continues the existing Café
> Quotidien export and the implemented Duels screens.
>
> **Status (2027-01-01):** designed (canvas "Duel result with its buttons in reach"), approved by
> the founder and implemented in the app on 2027-01-01 (`ResultsView` in
> `mobile/src/screens/main/DuelScreen.tsx`, `mobile/src/utils/questionsBelow.ts`). The two
> buttons stay in a bar above the tab bar, the rest scrolls, and "N more ↓" stands on the bar's
> line while questions are out of sight. Asked for after a phone test showed that both buttons
> were below the visible area on an iPhone 12. The website's result screen is unchanged.

## Why this exists

When a duel ends, the app shows who won, both scores, a note about the rating, and every
question with both players' marks. The two things a person can do next, "Back to Duels" and
"Rematch", come after all of that, at the very end of the scrolling page.

On an iPhone 12 the list of seven questions fills the rest of the screen, so the buttons lie
just below it, behind the tab bar. Nothing on the screen shows that there is more. A person
who does not think of scrolling sees no way to play again and no way back, at the moment
they are most likely to want another game.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Keep
everything on this screen recognisable, and do not introduce new tokens, fonts or components
beyond what the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md`,
  `docs/design/2026-07-15-mobile-tabs-tokens.md` and, for Duels,
  `docs/design/2026-07-15-mobile-duels-dark-tokens.md`.
- Reuse what the Duels screens already have: the outcome banner with its stamp, the stamp
  avatars, the mono micro-labels, the hairlines, the outlined and the filled button.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.

### What the screen holds today, from top to bottom
1. **Outcome banner**: a stamp (`YOU WON 🏆`, `YOU LOST` or `DRAW`), then both players side by
   side, each with a 36 px avatar, a 48 px score and a name. About 175 px high.
2. **Rating note**, one line in a box, one of three:
   - `Practice duel · rating unchanged` (against DuelBot, dashed border)
   - `Casual duel · No rating change or Beans`
   - `rating  +12 → 1512` (or a minus value)
3. **Question by question**: a small heading, then a row per question: your mark and points,
   the question text (up to three lines), the other player's mark and points. Each row is
   about 60 to 72 px high.
4. **Two buttons side by side**: `Back to Duels` (outlined, one third) and `↻ Rematch`
   (filled, two thirds). About 44 px high.

There is no header bar and no other way back on this screen. The app's bottom tab bar stays
visible under it.

### The space there is

| Phone | Screen | Free height between the status bar and the tab bar |
| --- | --- | --- |
| iPhone 12 (where it was found) | 390 × 844 | about 705 px |
| Small Android phone | 360 × 640 | about 530 px |
| Larger phone | 412 × 915 | about 790 px |

Today's content needs roughly 820 to 920 px with seven questions, which is the normal number.
The number of questions is a server setting, so a duel can be shorter or longer. Question texts vary
from one short line to three full lines. People may also use a larger text size.

### What must be true afterwards
- **Both actions are visible and tappable without scrolling**, on all three phones above, in
  every state, whatever the length of the questions.
- The outcome and both scores are also visible without scrolling. They are the point of the
  screen.
- The questions may scroll. If some are out of sight, it must be clear that there is more.
- Nothing covers a question's text or its marks when the person has scrolled to the end.
- It still looks calm when everything fits, for example a short duel on a tall phone.

How to get there is your decision. Two directions engineering can build easily: the buttons
stay in place at the bottom, above the tab bar, while the rest scrolls beneath them; or the
buttons move up, directly under the outcome. Making the upper part more compact can be
combined with either. Show one recommendation, not several variants, and say why.

### STAY ON LINE: design ONLY this screen

In light and dark, at 390 × 844 unless stated otherwise:
1. Won, against a person, with a rating change.
2. Lost, against DuelBot (practice note).
3. A draw, casual, with all seven questions three lines long.
4. State 3 scrolled to its end.
5. State 3 at 360 × 640, at the top.
6. State 1 at 412 × 915, the tallest of the three.

### Explicitly OUT OF SCOPE
- The Duels hub, the question screen with its countdown, the waiting screen ("Your run's
  in"), the "duel expired" screen and the "Save your rank" sheet, which can slide over this
  screen.
- The bottom tab bar itself.
- New actions such as sharing a result or adding a friend.
- New illustrations, sounds, confetti or other motion.
- The website's duel result.

### Words
Keep the existing texts as they are quoted above. If your design needs one more word, for
example to say that there are more questions below, propose it and keep it short. Usernames
are 3 to 15 letters, digits, `_` or `-`, for example `SwiftPhoenix63`: show one of full
length under its score.

### Data contract (use these real values; don't invent fields)

| Field | Values |
| --- | --- |
| Outcome | won, lost, draw |
| Scores | two whole numbers, 0 to 875 with seven questions |
| Opponent | a username, or `DuelBot` |
| Rating | the change and the new rating, or none (practice, casual) |
| Each question | its text; for each player right or wrong, and points from 0 to 125 |

There is no correct answer, no time per question and no category to show here.

### Deliverables
- The six states above, light + dark.
- Measurements: what scrolls and what stays, the height and insets of the button area, how
  it is separated from what scrolls beneath it (hairline, surface, nothing), its distance
  from the tab bar, and a tap target of at least 48 px for both buttons, all named from the
  existing token sheets.
- How the scrolling part ends, so that the last question is never hidden.
- What gives way first when the text size is larger.
- A token note confirming that no new token was introduced.
