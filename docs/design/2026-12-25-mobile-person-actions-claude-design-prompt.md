# Claude Design Prompt — Person actions on Discover (mobile)

> Handed to **Claude Design** on 2026-12-25. Engineering owns the behaviour; this prompt asked
> for **only the visual design** of one component.
>
> **Status (2026-12-25):** designed (two options, light and dark); the founder chose
> **A, the bottom sheet**; **implemented** in `mobile/src/components/UserActionsMenu.tsx`.
> Not built from the design: swipe-down to dismiss (the sheet closes by tapping outside, the
> close button or the system back gesture).

## Why this exists

Tapping a person on the Discover tab opened a centred dialog titled `Actions for <name>` with
five equal buttons (Send Message, Challenge to a duel, Rate User, Report User, Ignore User) and
a Cancel. On a phone it also came out narrow and about four-fifths of the screen high, with
Cancel floating in empty space. That layout fault was fixed, but the founder's verdict on the
corrected dialog was that it still is not a good design: it says nothing about the person and
gives Report and Ignore the same weight as Send Message.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do not
restyle anything that exists, and do not introduce new tokens, fonts or components beyond what
the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, stamped generative avatars, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`. Reuse the stamp avatar and the Discover
  card's wording for a person's details, and match the existing filter sheet.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.

### The engineering reality you're designing within
- The component opens when a person's card is tapped on Discover. It never opens for
  TriviaBot or SupportBot: tapping a bot goes straight to its chat.
- Five actions exist: send a message, challenge to a duel, rate, report, ignore. Report and
  ignore each open their own confirmation step afterwards.
- "Add friend" is on the card itself and is not repeated here.
- Known about the person: username (up to 30 characters), avatar, age range, gender, distance
  or "Location not set", interests, match percentage. No online state beyond the card's dot.
- An action that cannot be used is left out, not greyed.

### STAY ON LINE: design ONLY this component, light and dark, at ~360 px width
1. The component for an ordinary person.
2. The same with the longest username and more interests than fit.
3. If you propose more than one form, show each and say which you recommend and why.

### Explicitly OUT OF SCOPE
- The Discover card, the report and ignore confirmation steps, the rating screen.
- The web app.
- New illustrations, sounds, or motion beyond a simple slide or fade.

### Deliverables
- The states above, light + dark, in place over the Discover tab.
- Measurements named from the existing token sheets.
- A note confirming that no new token was introduced.

## What came back

- **A, bottom sheet (chosen):** handle; the person (avatar 56, name, details line, up to four
  interests); one primary "Send message"; a quiet group (Challenge to a duel, Rate); the
  destructive group (Report, Ignore) set apart in the error colour; a close button, no Cancel.
- **B, compact dialog:** the same header and primary button, the four other actions as a
  2 × 2 grid of tiles.
