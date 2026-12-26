# Claude Design Prompt — Ignored people (web) and the sign-out warning (mobile)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will
> build it after the design is back; this prompt requests **only the visual design** of two
> small pieces. It continues the existing Café Quotidien export and the implemented
> screens.

## Why this exists

A launch check on 26 December 2026 found two places where one platform has something the
other lacks.

1. **Web: an ignore cannot be undone.** Ignoring a person removes them from Active, Chat
   and the feed, so the menu that ignored them is no longer reachable. The Android and iOS
   app has an "Ignored Users" screen in Settings; the web app has nothing. Someone who
   ignores a person by mistake on the web has no way back.
2. **App: signing out of an anonymous account gives no warning.** An anonymous account has
   no email and no password. After sign-out nobody can get back into it. The web app says
   so before it signs the person out and offers to link an email. The app asks only
   "Are you sure you want to logout?" in a plain system dialog.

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
- Web pieces to reuse exactly: the Profile tab's numbered sections (`01 · ABOUT`,
  `02 · RECOVERY`, `03 · PRIVACY`, `04 · APP`), its plain rows (**Friends**,
  **Help & Support**, **Export my data**), the Friends page (back arrow, title, one row per
  person with the stamped avatar and username, the dashed empty box), the outlined small
  button, and the toast in the bottom right corner.
- App pieces to reuse exactly: the Settings list rows, the themed dialog already used for
  "Confirm Deletion" (Paper `Dialog` on the café surface), `WarnCallout` (the boxed
  warn-toned note), `Eyebrow` (mono uppercase micro-label), the filled terracotta button,
  the outlined button and the text button.

---

## Part 1: Ignored people (web)

### The engineering reality you're designing within
- One request returns everyone the person has ignored, sorted by username. Each entry has
  a **username** (up to 30 characters) and the **generated avatar** for that username.
  Nothing else: no date, no location, no rating, no interests, no online state.
- One action per person: **stop ignoring**. It takes effect at once. The person can be
  ignored again from their menu, so the action is not destructive.
- Stopping an ignore brings the person back into Active, Chat and the feed. It does **not**
  bring back a friendship: ignoring someone ends the friendship, and a new friend request
  is needed. The list should say this once, briefly.
- The other person is never told they were ignored or that the ignore ended.
- The list is usually empty or holds one to three people. It can hold dozens.
- The web app is a single centred column (about 480 px wide on a desktop, full width on a
  phone). There is no sidebar.

### STAY ON LINE: design ONLY these, light and dark, at 360 px and at 480 px

1. **The way in.** One row in the Profile tab that leads to the list, with the number of
   ignored people when it is not zero. Place it in `03 · PRIVACY` or beside **Friends** in
   `04 · APP`, and say which and why.
2. **The list with three people**, one of them with a 30-character username.
3. **The list with many people** (show twelve), to settle scrolling and spacing.
4. **Empty list.**
5. **Loading**, and **could not load** with a way to try again.
6. **One row while its ignore is being lifted**, and **the row when that failed**.
7. **After an ignore is lifted**: what the person sees (the row leaves, a toast, or both).

Decide whether the list is its own page like Friends or opens in place inside the Profile
tab, and say which and why. Decide whether lifting an ignore asks for confirmation; the
action is easy to reverse, so engineering leans towards no confirmation.

### Wording
Use "people", never "users" (the app says "Sitting nearby · 1 person"). Suggested: the
row and page are called **Ignored people**; the action is **Stop ignoring**. Change these
if a clearer plain-English pair exists; engineering will rename the app's "Ignored Users"
screen to match.

---

## Part 2: The sign-out warning (mobile app)

### The engineering reality you're designing within
- The app knows three cases when **Sign out** is tapped in Settings:

  | Case | What is true | What the web app does today |
  | --- | --- | --- |
  | **No email** (anonymous) | Nobody can sign back in to this account after sign-out | Warning with three choices |
  | **Email linked, not verified** | The email cannot be used to sign in until it is verified | Warning with two choices |
  | **Email verified** | Sign-in works again from any device | Signs out at once |

- Web wording, to be carried over with "this phone" in place of "this browser":
  - No email. Title: `You can't sign back in to this account`. Body:
    `<username> has no email linked, so it exists only on this phone. If you sign out, it — with your chats, friends and duels — is gone for good. Link an email first to keep it.`
    Choices: `Stay signed in` · `Link an email` · `Sign out anyway`.
  - Not verified. Title: `Verify your email first`. Body:
    `Your email isn't verified yet, so you can't sign back in with it. Verify it from the link we emailed you before signing out, or you may lose this account.`
    Choices: `Stay signed in` · `Sign out anyway`.
- One sentence of the no-email body may change. Today the profile of a signed-out
  anonymous account stays on the server; whether sign-out should also remove it is an open
  engineering decision. Leave room for a body of up to four short lines.
  (Decided 2026-12-27: "Sign out anyway" on an account with no email deletes it, so
  "gone for good" is true and the wording stays.)
- **Link an email** closes the warning and opens the existing "Link Email" form in
  Settings. That form is not part of this work.
- The app can talk to more than one server, and each keeps its own sign-in. On a server
  other than the default one, the body names it: `…exists only on this phone, on
  chat.example.org.` A server name can be up to about 40 characters.
- Signing out takes a moment and can fail (no connection). The warning needs a
  **signing out** state and a **could not sign out** state with the text
  `Couldn't sign out. Check your connection and try again.`
- The system dialog used today cannot be styled and allows at most three buttons on
  Android. The replacement is drawn by the app, so it can be the themed dialog or a
  bottom sheet. Choose one and say why.
- The safe choice must be the easy one. **Sign out anyway** is the destructive choice and
  must not be the most prominent button.

### STAY ON LINE: design ONLY this component, light and dark, at ~360 px width

1. **No email**: the three-choice warning.
2. **No email, on another server**: the same with the server named.
3. **Email linked, not verified**: the two-choice warning.
4. **Email verified**: a plain confirmation in the same component (`Sign out?` ·
   `Stay signed in` · `Sign out`), or none at all. Say which and why.
5. **Signing out** (choices disabled, progress shown).
6. **Could not sign out.**
7. **A 30-character username** in the no-email body, to settle wrapping.

Show each in place over the Settings screen.

---

## Explicitly OUT OF SCOPE
- The app's existing Ignored Users screen (it works; engineering only renames it).
- The web sign-out dialog (it exists and stays as it is).
- The ignore action itself, the person menu, and the report dialog.
- The "Link Email" form, email verification, and password reset.
- Account deletion and data export.
- The Settings screen and the Profile tab beyond the one new row.
- New illustrations, icons outside the existing set, sounds, or motion beyond the
  dialog's or sheet's standard entrance.

## Data contract (use these real values; don't invent fields)

| Piece | Field | Values |
| --- | --- | --- |
| Ignored people | Username | up to 30 characters, e.g. `QuietHeron12` |
| Ignored people | Avatar | the existing generated stamp for that username |
| Ignored people | Count | 0 to dozens |
| Sign-out warning | Username | up to 30 characters |
| Sign-out warning | Case | no email · not verified · verified |
| Sign-out warning | Server name | absent on the default server; otherwise a host name |

There is no "ignored since" date, no reason, no location and no online state in either
piece.

## Deliverables
- Part 1: the seven states, light + dark, at 360 px and 480 px, with the placement
  decision (which section; page or in place) and the confirmation decision.
- Part 2: the seven states, light + dark, at ~360 px, shown over Settings, with the
  dialog-or-sheet decision and the verified-email decision.
- Measurements for both: insets, row height, corner radius, avatar size, text styles and
  button variants, all named from the existing token sheets.
- A token note confirming that no new token was introduced.

## Outcome

Approved by the founder on 2026-12-27 and built as designed: the web page `/ignored`
(`client/src/pages/ignored.tsx`) with its row in Profile → `03 · PRIVACY`, and the app's
`SignOutDialog` (`mobile/src/components/SignOutDialog.tsx`). The app's warn box is the
existing `WarnCallout`, so it keeps that primitive's tinted background.
