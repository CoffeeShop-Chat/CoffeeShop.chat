# Claude Design Prompt — asking before Google Analytics (web only)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour, which is already
> built with plain existing components (`client/src/components/AnalyticsConsent.tsx`). This prompt
> requests **only the visual design** of one small prompt and one settings row.
>
> **Status (2026-12-26):** designed, approved and implemented. Decisions: bottom-right corner from
> 640 px up, no box while a chat is open, a "Your choice" eyebrow, 44 px buttons and the shorter body
> text in `AnalyticsConsent.tsx`.

## Why this exists

The website counts visits with Google Analytics. It now asks first: nothing is loaded from Google
until the visitor allows it. The prompt is the first thing a new visitor sees on the home page, so it
should feel like the café talking, not like a cookie wall.

## Prompt to Claude Design

You are extending an existing, approved design system, **"Café Quotidien"**. Continue the current
design. Do not restyle anything that exists and do not add colours, fonts, radii, shadows or tokens.
Reuse the existing web primitives (`cs-btn`, `cs-body`, `h-display`, `eyebrow`, `mono`, the switch
row used in Profile → Settings).

### Design ONLY these two things, light and dark

**1. The prompt.** A small card over the bottom of the page. The page stays usable behind it.

- Heading: **May we count your visit?**
- Body: *With your permission, Google Analytics tells us which pages and features people use. Google
  gets your IP address and country, sets cookies, and may process this outside Bangladesh. It never
  gets your messages or username. Everything works the same if you say no, and you can change your
  mind on the Privacy page.* ("Privacy page" is a link.)
- Buttons: **No thanks** and **Allow**.

**2. The settings row.** The same choice as a switch, at the top of `/privacy` and in Profile →
Settings under "Message Sound".

- Title: **Google Analytics**. Helper: *Let us count which pages and features you use*. Off unless
  the visitor allowed it.

### Rules that come from the law, not from taste

- Both buttons must have **equal weight**: same size, same style, same prominence. No crema accent on
  "Allow" alone, no greyed-out "No thanks", no third "manage" step.
- No close (×) button and no timer. Until a button is pressed the answer is "no".
- No dimmed background and no blocking: a visitor can read and sign up without answering.
- The full body text must be visible without expanding anything.

### Where it has to fit

- ~360 px wide phones, where the home page's main button must remain reachable by scrolling, and the
  chat screen, whose message box is also at the bottom of the page. Propose a placement for the chat
  screen if the bottom card is wrong there.
- 1280 px desktop: the card is at most ~576 px wide today; propose centre or corner.

### Out of scope

The Privacy page's text, the other settings rows, the sign-up steps, and the mobile app (it has no
Google Analytics).

### Deliverables

- The prompt on the home page and on the chat screen, at ~360 px and 1280 px, light and dark.
- The settings row in both places, on and off.
- A shorter body text if this one does not fit, keeping every fact in it.
- A note confirming that no new token was introduced.
