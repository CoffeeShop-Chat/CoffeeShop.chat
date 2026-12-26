# Claude Design Prompt — Chat window: who you are talking to (mobile)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour; this
> prompt requests **only the visual design**. It continues the Café Quotidien export.

## Why this exists

In the app, the chat window showed the other person's name and nothing else. To
remember who that was (age range, interests, how well you match) you had to leave the
chat and find them again in Discover, where they may no longer be listed. The founder
asked on 25 December 2026 for the chat window to carry the same facts as the Discover
card, including the avatar.

## Prompt to Claude Design

Continue the approved design system. No new tokens, fonts or components.

### What to design (light and dark, ~360 px)
1. **Header while you talk**: avatar, name with the online dot, one line of facts.
2. **A new conversation**: what the empty chat shows.
3. **The card on demand**: what a tap on the header opens.
4. **A bot** (TriviaBot, SupportBot).

### Data contract (real fields only)
Username, avatar, age range, gender, distance (may be absent), average rating and
count, match percentage, bio, interests, the interests shared with the viewer, online
within five minutes (absent when the person hides it).

### Rules
- Exactly what Discover shows, nothing more: no finer distance, no last-seen time.
- "Prefer not to say" is left out, never printed.
- Still shown when the person is no longer in Discover.

### Out of scope
The website's chat window (it already shows these facts), message bubbles, the
composer, the Chats list.

## Result (approved by the founder, 25 December 2026)

Canvas: *CoffeeShop — Chat window: who you are talking to*, private to the founder.

- **Header**: 40 px avatar tile with the online dot, name in the headline font at 16,
  one line "26-35 · Female · 60% match"; the whole title is one button.
- **New conversation**: the person's whole card in the middle of the screen (72 px
  avatar, name, age range · gender · distance, rating, match bar, bio, interest chips
  with shared ones in crema, "You both like Movies. Say hello.").
- **Tap the header**: the existing person sheet, with rating, match, bio and Add friend
  added, and without "Send message".
- **Bot**: avatar, BOT stamp, "Trivia games · always here"; no card.
- No new token.

## Built as

- Server: `GET /api/users/:id/card` (`server/personCard.ts`): the Discover facts for
  this viewer; distance only between two GPS positions inside the 50 km discovery
  radius, on the ~1 km grid; 404 for anyone ignored in either direction.
- App: `ChatPersonHeader`, `ChatIntroCard`, `UserActionsMenu` (`inChat`),
  `utils/chatPerson.ts`, `services/personCardApi.ts`, wired in `ChatScreen`.
