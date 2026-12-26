# Claude Design Prompt — New-message banner inside the open app (mobile)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of one
> small component. It continues the existing Café Quotidien export and the implemented
> mobile screens.
>
> **Status (2026-12-25):** designed as a Claude Design canvas (light and dark, six states in
> place, anatomy and measurements) and **implemented** in
> `mobile/src/components/NewMessageBanner.tsx` with its rules in
> `mobile/src/utils/messageBanner.ts`. As designed: the crema-soft notice surface
> (`primaryContainer`); the count reads `3 NEW` beside the name; on a pushed screen the banner
> sits under the header so Back stays free. Two things differ from the canvas: during a duel
> only the small untappable `1 NEW MESSAGE` marker is shown and the full banner is **not**
> shown afterwards (the canvas held it until the question ended); and the banner dismisses by
> swiping **up** only, not sideways.

## Why this exists

When a message arrives while the app is open, the only sign today is the unread badge in
the Chats list. Someone reading the Feed or playing a duel does not notice a reply until
they happen to open Chats. A phone test on 23 December 2026 showed exactly that: a reply
arrived and nothing told the person. System notifications cover the case where the app is
off screen; this banner covers the case where it is on screen.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do
not restyle anything that exists, and do not introduce new tokens, fonts or components
beyond what the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, stamped generative avatars, first-class light **and** dark mode.
- Binding token sheet: `docs/design/2026-07-11-mobile-auth-tokens.md`. Reuse the existing
  primitives: the stamped avatar, `Eyebrow` (mono uppercase micro-label), the `BOT` stamp
  used in the Chats list, and the bottom tab bar's hairline and crema treatment.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.

### The engineering reality you're designing within
- The banner appears when a chat message arrives over the live connection **while the app
  is on screen and the person is not looking at that conversation**.
- It never appears for the conversation that is open, and never while the app is off
  screen (the system notification does that job).
- It is temporary: it leaves by itself after about four seconds, can be swiped away, and a
  tap opens that conversation.
- It must not take over the screen or steal focus. It sits above the content of any of the
  five tabs and of pushed screens (a post, a profile, settings), clear of the status bar
  and of the navigation header's back button.
- During a timed duel question a 15-second timer is running. Say how the banner behaves
  there: a smaller form that covers neither the question nor the timer, or held back until
  the question ends.
- Messages can arrive in bursts. There is one banner at a time, never a stack.

### STAY ON LINE: design ONLY this component, light and dark, at ~360 px width

1. **Single message**: sender's stamped avatar, username, one line of the message, cut off
   with an ellipsis.
2. **Voice message**: same, with the fixed text `Voice message` and the existing mic glyph
   instead of a text preview.
3. **Bot sender** (TriviaBot, SupportBot): same, with the existing `BOT` stamp.
4. **Several messages from one person** while the banner is showing: the preview is
   replaced by the newest message and a count, e.g. `3 new messages`.
5. **Messages from several people** while the banner is showing: one banner reading
   `New messages from 2 people`, which opens the Chats list.
6. **Compact form for a duel question**, if you choose that over holding it back.

Show it in place over: the Discover tab, the Feed tab, a pushed Post screen (with the
navigation header) and a duel question.

### Explicitly OUT OF SCOPE
- System (lock-screen and shade) notifications, their icon and their wording.
- The Chats list, the chat screen, the unread badge and the tab-bar dot.
- Banners for likes, comments, ratings, friend requests or duel challenges.
- Notification settings or permission screens.
- The web app.
- New illustrations, sounds, or motion beyond a simple slide or fade in and out.

### Data contract (use these real values; don't invent fields)

| Field | Values |
| --- | --- |
| Sender username | up to 30 characters, e.g. `FreeLion80` |
| Sender avatar | the existing generated stamp for that username |
| Sender kind | person or bot |
| Preview | the message text (plain, can be long, any script including Bengali), or the fixed `Voice message` |
| Count | 1, or the number of unseen messages while the banner is up |

There is no message timestamp to show (it is always "now"), no location, no online state
and no Pro badge in this component.

### Deliverables
- The six states above, light + dark, at ~360 px, each shown in place on at least one of
  the four screens listed.
- The banner's measurements: height, insets from the screen edges and the status bar,
  corner radius, avatar size, text styles, all named from the existing token sheet.
- How it enters, leaves and is swiped away, in one or two sentences.
- Your decision for the duel question (compact or held back), with the reason.
- A token note confirming that no new token was introduced.
