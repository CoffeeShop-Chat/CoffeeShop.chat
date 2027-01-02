# Claude Design Prompt — Remove a friend (mobile and web)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of one
> small action and its confirmation. It continues the existing Café Quotidien export and
> the implemented screens.
>
> **Status (2027-01-02):** designed, approved by the founder and built. See Outcome at the end.

## Why this exists

A person can add a friend, cancel their own request, and accept or decline someone else's.
Once two people are friends, there is no way back: the friend control becomes a quiet
`Friends ✓` label that does nothing. The only way to end a friendship today is to ignore
the person, which also hides both people from each other and stops their messages.

That is too strong for "I'd rather not have them on my list". The server can already end a
friendship on its own. The app and the website only need a way to ask for it.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do
not restyle anything that exists, and do not introduce new tokens, fonts or components
beyond what the system already provides.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta
  "crema" accent, stamped generated avatars, first-class light **and** dark mode.
- Binding token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- Three fonts only: Bricolage Grotesque SemiBold, Geist Regular/Medium, JetBrains Mono.
- App pieces to reuse: the Friends screen's card, the person sheet, and the themed dialog
  already used for the sign-out warning and "Confirm Deletion".
- Web pieces to reuse: the Friends page row, the crema `✓ Friends` stamp, the outlined
  button, the three-dot menu, the confirmation dialog used for Ignore, and the toast.

### Where a friend appears today

| Place | What is there now |
| --- | --- |
| **App, Friends screen** | One card per friend: 56 px avatar, name, `PRO` and badge marks, stars, city and country, up to four interest chips and `+n`. Bottom right: one tonal `Message` button |
| **App, person sheet in a chat** (tap the name at the top) | Avatar, name, interests, rating, bio, then the friend control (`Friends ✓`). Below it one group with `Challenge to a duel` and `Rate`, and a second group in the error colour with `Report` and `Ignore`. Rows are 52 px high |
| **App, Discover card** | The friend control at the foot of the card |
| **Web, Friends page** | One row per friend: avatar, name, stars, place, interests, and an outlined `Message` button on the right |
| **Web, chat header** | The `✓ Friends` stamp under the name, and a three-dot menu: `Add to favorites`, `Report User`, `Ignore`, `Delete` |
| **Web, Active list** | The friend control inside the person's three-dot menu |
| **Web, duel result** | The friend control beside the opponent |

### The engineering reality you're designing within
- **The friendship ends for both people.** Each disappears from the other's list.
- **The other person is not notified.** They may notice later that the name is gone.
- **Nothing else changes.** The chat and its messages stay, both can still write in it, and
  both still see each other in Discover and the feed.
- **Becoming friends again needs a new request** that the other person accepts. So it is not
  destructive like deleting, but it cannot be undone alone.
- It takes effect as soon as the server answers, usually well under a second. It can fail
  without a connection; the friendship then stays as it was.
- A friends list holds 0 to 20 people for an account without an email, up to 500 with one.

### What must be true afterwards
- A person looking for it finds it on the Friends screen without help.
- It is hard to do by accident. `Message` remains the main action on every friend.
- It is clearly different from `Ignore`. Someone who only wants a shorter list must not
  block a person by mistake, and the other way round.
- It is calm. Removing a friend is an ordinary choice, not an alarm.

### Decisions to make (show one recommendation for each and say why)
1. **The way in on the Friends screen and page**: for example a small overflow menu on the
   card, or a quiet second button beside `Message`.
2. **Outside the Friends screen**: whether `Friends ✓` itself becomes tappable, or the action
   is a row in the person sheet and the three-dot menus. If `Friends ✓` becomes tappable, it
   must look so. If the action is not worth having in one of the places listed above, say
   which and leave it out.
3. **Confirmation**: engineering leans towards asking once, because it cannot be undone alone.
4. **What the person sees after it worked**: the card leaves, a short message, or both.

### STAY ON LINE: design ONLY these, light and dark

**App, at 390 × 844**
1. The Friends screen with three friends, showing the way in. One friend has a 15-character
   name with both the `PRO` and a badge mark.
2. The way in, opened (if your choice opens something).
3. The confirmation.
4. The confirmation while the removal is running, and when it failed.
5. The Friends screen just after the removal.
6. The person sheet in a chat with a friend, showing your decision 2.
7. State 1 at 360 × 640.

**Web, one centred column**
8. The Friends page with three friends and the way in, at 360 px and at 480 px.
9. The confirmation at 360 px.
10. The chat header or its menu with a friend, showing your decision 2.

### Explicitly OUT OF SCOPE
- Ignore, Report and their dialogs.
- Adding, cancelling, accepting and declining requests, and the Requests tab.
- Removing several friends at once, sorting or searching the list.
- The Discover card's and the Active list's layout beyond the friend control itself.
- Deleting a chat.
- New illustrations, sounds, or motion beyond the standard entrance of a dialog or menu.

### Words
Use "people", never "users". Suggested, to be changed if something clearer exists:

- Action: `Remove friend`
- Confirmation title: `Remove <username> as a friend?`
- Confirmation body: `You'll both disappear from each other's friends list. Your chat stays. To be friends again, one of you has to send a new request.`
- Choices: `Cancel` · `Remove friend`
- After it worked: `<username> is no longer on your friends list.`
- When it failed: `Couldn't remove <username>. Check your connection and try again.`

If the confirmation should also say that the person is not notified, propose the sentence
and keep it short.

### Data contract (use these real values; don't invent fields)

| Field | Values |
| --- | --- |
| Username | 3 to 15 letters, digits, `_` or `-`, for example `SwiftPhoenix63` |
| Avatar | the existing generated stamp for that username |
| PRO mark, trivia badge | each present or absent |
| Rating | one to five stars with a count, or `No ratings yet` in the app |
| Place | city and country as text, or nothing |
| Interests | any number; the app shows four and `+n` |

There is no "friends since" date, no last-seen time, no online state and no distance on a
friend.

### Deliverables
- The ten states above, light + dark.
- The four decisions, each with one sentence of reasoning.
- Measurements: position and size of the way in, distance from `Message`, and a tap target of
  at least 48 px in the app and 44 px on the web, all named from the existing token sheets.
- What a screen reader should say for the way in, for example `Remove SwiftPhoenix63 as a
  friend`.
- A token note confirming that no new token was introduced.

## Outcome

Approved by the founder on 2027-01-02, with one rule added after this brief was written:
**whoever removed or declined the other last is the only one who can send the next request.**
So the confirmation says `After this, only you can send a new friend request.`, and the other
person sees a greyed-out `Add friend` with `Only <username> can send a request.`

- Way in: three dots in the top right corner of the friend's card or row.
- Elsewhere: a `Remove friend` row in the app's person sheet and in the website's two
  three-dot menus. `Friends ✓` stays a label; the Discover card and the duel result have no row.
- Confirmation: asks once; the button is the primary colour, not red.
- Afterwards: the card leaves; a line at the top of the app's list for 6 seconds, a toast on the web.

Built in `RemoveFriendDialog.tsx` (app and web), `FriendsScreen.tsx`, `friends.tsx`, `AddFriend.tsx`.
