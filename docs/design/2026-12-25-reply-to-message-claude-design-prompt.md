# Claude Design Prompt — Reply to a message (mobile + web)

> Handed to **Claude Design** on 2026-12-25, before anything was built, at the founder's request
> ("first get it designed by Claude design and then implement it").
> Engineering owns the behaviour; this prompt asked for **only the visual design**.
>
> **Status (2026-12-25):** designed (app light and dark, website light) and **implemented**:
> the swipe / press-and-hold gesture, the bar above the text box, the quote in a bubble, the
> ring on the original, and the website's reply button.

## Why this exists

In a chat that moves quickly, an answer can land several messages below the question it
belongs to, and nothing says which message it answers. Replying to one particular message
fixes that. Before this the chat had no such thing: not in the database, the server, the
website or the app.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do not
restyle anything that exists, and do not introduce new tokens, fonts or components.**

### Source of truth
- Design language: **"Café Quotidien"**, light and dark. Token sheets:
  `docs/design/2026-07-11-mobile-auth-tokens.md`, `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- Reuse the existing message bubbles (crema for your own, card with a hairline for received),
  the text box and send button, and the mono eyebrow.

### The engineering reality you're designing within
- A reply stores only the id of the message it answers. The quote is built by the server from
  the stored original, so it is one short line (140 characters at most) and cannot be edited.
- Only a message from the same conversation can be quoted.
- A voice message is quoted by kind only: a mic and `Voice message`.
- If the original is erased later, the reply stays and loses its quote.
- The chat loads the latest 500 messages. An original further back cannot be scrolled to.
- Not offered in chats with TriviaBot or SupportBot, on trivia question tickets, or in a
  paused conversation.
- An older app version shows a reply as an ordinary message.

### Design ONLY this
1. **Starting a reply in the app:** a gesture on a bubble, with a way in that does not need
   the gesture (for a screen reader, and for people who never find the gesture).
2. **Writing the reply:** what tells the person whom and what they are answering, and how to
   back out.
3. **A reply in the chat:** the quote in your own bubble and in a received one, including a
   quoted voice message.
4. **Going to the original:** what a tap on the quote does.
5. **The website chat:** the same four things with a pointer and a keyboard.

### Explicitly OUT OF SCOPE
- Reactions, forwarding, editing or deleting a message, copying text.
- Threads or any view of "all replies to this message".
- Notifications and the in-app banner (their text does not change).
- The Chats list.

## What came back

Canvas: "CoffeeShop — Reply to a message" (private Claude Design artifact).

| Piece | Decision |
| --- | --- |
| Start (app) | Swipe the bubble to the right; a reply arrow appears, and letting go past 56 px starts the reply. Press and hold does the same. A screen reader gets a `Reply` action on the message text. |
| Start (web) | A round reply button beside the bubble, shown on hover and keyboard focus, always shown on touch screens. |
| Writing | A bar above the text box: reply arrow, `REPLYING TO <NAME>` (or `YOURSELF`) in the mono eyebrow, one line of the original, and an X. Sending clears it; on the web Escape cancels too. |
| Quote | A tinted block at the top of the bubble, radius 10: the author (`YOU` for your own message) and one line. In a received bubble the ground is `surfaceVariant`; in your own it is the bubble darkened with 18% ink (14% in dark), so the text keeps about 5:1. |
| Original | A tap on the quote scrolls to the original and rings it in `primary` (2 px, drawn outside the bubble so nothing moves) for 1.2 s. |

No new token was introduced.
