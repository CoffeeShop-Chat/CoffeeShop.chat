# Claude Design Prompt — Earlier messages in a long chat (mobile + web)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of two
> small pieces of the chat screen. It continues the existing Café Quotidien export and the
> implemented chat screens.
>
> **Status (2027-01-01):** designed, and the design approved by the founder on 2027-01-01 (canvas "Earlier messages in a long chat": the app in light
> and dark, the website in light and dark). Asked for by the founder on 2026-12-31 ("can't we
> hide the older messages by showing 'click to show previous messages' or something like
> that?", then "Use Claude Design"). **Implemented in the app:** the "Show earlier messages" row,
> the "Beginning of this conversation" mark and the "N new" marker
> (`mobile/src/components/EarlierMessages.tsx`, `NewMessagesBelow.tsx`; rules in
> `mobile/src/utils/chatWindow.ts`). **Not built:** the "loading" and "could not load" states of
> the row, which belong to loading messages from the server beyond the newest 500 (the app holds
> every message it can show, so a tap never waits or fails), and both pieces on the website.

## Why this exists

A chat screen lays out every message it has, up to the newest 500, each time the chat is
opened, and then keeps adding rows for as long as the chat stays open. In a long chat that
costs about five seconds before the newest message is on screen, and a phone test on
31 December 2026 (a two-hour TriviaBot game, about 600 answers in one sitting) ended with a
list so long that it would not hold still.

Most people open a chat to read the last few messages. So the chat will show only the
latest messages, and offer the earlier ones on request. That needs one new control. It also
changes one habit of the list: it will no longer pull a person down to the newest message
while they are reading further up, so they need to be told when something new has arrived
below.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do
not restyle anything that exists, and do not introduce new tokens, fonts or components
beyond what the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- Reuse what the chat screen already has: the message bubbles (crema for your own, card
  with a hairline for received), the day and time micro-labels, the mono `Eyebrow`, the
  TriviaBot question ticket, the reply bar and the text box with its send button.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.

### The engineering reality you're designing within

**1. Earlier messages**
- A chat opens showing its **latest 50 messages**. If the chat has more, a control sits
  **above the oldest message shown**, as the first thing in the list. It scrolls with the
  messages; it is not pinned to the header and never covers a message.
- Using it reveals the **next 50 earlier messages** above. The message the person was
  looking at stays where it was on screen; the list does not jump.
- Revealing is usually instant, because the app already holds the newest 500 messages.
  Beyond those 500 it has to ask the server, which can take a moment or fail. So the
  control has a waiting state and a "could not load, try again" state.
- When there is nothing earlier, the control is replaced by a quiet marker for the
  beginning of the conversation, or by nothing: your choice, say which.
- While a person chats, the list is kept short: as new messages arrive at the bottom, the
  oldest rows leave the top and the control is there again.
- A chat with 50 messages or fewer never shows the control.
- It must work above any kind of first row: a received bubble, one's own bubble or a
  TriviaBot question ticket.

**2. New messages below**
- If the person has scrolled up to read and a message arrives, the list stays where it is.
  A small marker tells them there is something new at the bottom; a tap goes there.
- If they are already at the bottom, there is no marker: the new message is simply shown.
- The marker goes away when they reach the bottom, by tap or by scrolling.
- It sits over the lower edge of the message list, above the text box and the reply bar,
  and must not cover the send button or a TriviaBot answer tile the person may want to tap.
- It counts messages only if that fits: `1 new message`, `3 new messages`.

### STAY ON LINE: design ONLY these two pieces

On the app (~360 px) and on the website's chat window, each in light and dark, for each
piece:

**Earlier messages control**
1. At rest, with earlier messages available.
2. Waiting for the server.
3. Could not load, with a way to try again.
4. The beginning of the conversation (the marker, or your decision to show nothing).

Show it in place above a received bubble and above a TriviaBot question ticket.

**New messages below**
5. One new message.
6. Several new messages.
7. In a TriviaBot chat, where the newest thing is a question ticket with answer tiles.

### Explicitly OUT OF SCOPE
- The bubbles, tickets, reply bar, text box, header and tab bar themselves.
- Search inside a chat, jumping to a date, pinned messages, message deletion.
- The Chats list, unread badges, the banner for messages from other chats.
- Loading skeletons for a whole chat, and empty chats.
- New illustrations, sounds, or motion beyond a simple fade.

### Words (engineering's proposal; change them if the design reads better otherwise)

| Place | Text |
| --- | --- |
| Earlier messages, at rest | `Show earlier messages` |
| Waiting | `Loading…` |
| Could not load | `Couldn't load earlier messages. Try again` |
| Beginning | `Beginning of this conversation` |
| New below, one | `1 new message` |
| New below, several | `3 new messages` |

Keep every text short enough for a 320 px wide phone, and remember that usernames and
messages around it can be in any script, including Bengali.

### Data contract (use these real values; don't invent fields)

| Field | Values |
| --- | --- |
| Messages shown | the latest 50, then 100, 150 … as earlier ones are revealed |
| Earlier messages available | yes or no; a count is known only up to 500 in total, so do not design around an exact number |
| State of the control | at rest, waiting, failed, beginning reached |
| New messages below | a whole number, 1 or more, while the person is scrolled up |

There is no date for "the conversation began" to show, no member list and no search field.

### Deliverables
- The seven states above, on the app and on the website, light + dark, each shown in place
  in a chat.
- Measurements for both pieces: height, insets, corner radius, text styles, tap target
  (at least 44 px high on the app), all named from the existing token sheets.
- Where exactly the "new messages below" marker sits when the reply bar is open and when
  the keyboard is open.
- Your decision for the beginning of the conversation (marker or nothing), with the reason.
- A token note confirming that no new token was introduced.
