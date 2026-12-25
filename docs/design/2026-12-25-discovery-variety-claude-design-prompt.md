# Claude Design Prompt: "Also around" and Load more on Discover (web + mobile)

> Prepared for **Claude Design** on 2026-12-25. Engineering owns the behaviour; this asks for
> **only the visual design** of additions to an existing list.
> Behaviour: `docs/superpowers/specs/2026-12-25-discovery-variety-design.md`.
>
> **Status (2026-12-25):** designed and approved by the founder. Implemented on web and in the app:
> <https://claude.ai/artifact/1kAn1c9m7pnoQZe5mXrMya>

## Why this exists

People who stay in one area see the same people every day. When few people are nearby, the
list will now continue with people further away. When many are nearby, it will offer more than
the first page. The current screens have no place for either.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do not
restyle anything that exists, and do not introduce new tokens, fonts or components beyond what
the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, stamped generative avatars, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.
- Existing web screen: `client/src/components/users/ActiveUsersTab.tsx`. Eyebrow "at the bar
  now", title "Sitting nearby", a people count, one mono line below, then one bordered card
  with divided rows.
- Existing mobile screen: `mobile/src/screens/main/ActiveUsersScreen.tsx` and `UserCard.tsx`.
  App bar "Discover People", eyebrow "people nearby" with a FILTERS stamp, then cards.

### The engineering reality you're designing within
- The list has two parts: people nearby, then people around. Either can be empty. The second
  appears only when fewer than 20 people are nearby.
- TriviaBot and SupportBot are always the first two rows.
- Working heading for the second part: **"Also around"**. It must not suggest that these
  people are online now, or say when they were active. Better wording is welcome.
- Distance is now one of four labels: "under 10 km", "10-50 km", "50-100 km", "over 100 km".
  Some people have none. The longest must fit beside a 30-character username and a badge.
- "Load more" fetches the next 50 and can be idle, loading or failed. It disappears at the
  end of the list.
- The web line "within 50 km · sorted by shared interests" becomes inaccurate, because the
  list may go further and the order changes daily. Propose a short replacement.

### STAY ON LINE: design ONLY these, light and dark, web (desktop and 390 px) and mobile (~360 px)
1. A few people nearby, followed by the second part.
2. Nobody nearby: the two bots, one short line, then the second part.
3. Nobody anywhere: the two bots and an empty state. No "Widen your radius"; there is no
   such control.
4. The end of a full page with Load more: idle, loading and failed.
5. One person row or card with each distance label, and one with none.

### Explicitly OUT OF SCOPE
- Row actions, the person sheet, the filter sheet, badges and avatars.
- Any distance selector or map.
- Any label for newcomers or for how a person was chosen.
- New illustrations, sounds or motion.

### Deliverables
- The states above, light and dark.
- Final copy for the heading, the web line, the empty states and Load more.
- Measurements named from the existing token sheets.
- A note confirming that no new token was introduced.
