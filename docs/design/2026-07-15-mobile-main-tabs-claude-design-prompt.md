# Claude Design Prompt — Mobile Main Tabs (Café Quotidien)

> **Status: Draft — not yet run in Claude Design.** Founder observation (2026-07-14, v1.1
> beta test): "The color theme/design of 'Duels' tab is different from other tabs. Actually
> 'Duels' tab design is following the web app design faithfully, the other tabs are
> different." Root cause: the Café Quotidien pass only ever covered the five auth/onboarding
> screens; Duels was hand-ported from the web design; the four main tabs still render
> near-stock react-native-paper with legacy hardcoded hex. This prompt requests the missing
> four tabs. It is also the root cause of the dark-mode feed-legibility complaint (patched
> functionally in PR #91; the visual design is still owed).

## Context

GeoWhisper / CoffeeShop.chat's mobile app (React Native, Android-first) has a complete,
implemented Café Quotidien theme module — light **and** dark `MD3Theme` objects, custom
roles (`cremaText`, `warn`, `warnText`, `success`), `roundness: 3`, and the three-font map
(Bricolage Grotesque SemiBold for display, Geist Regular/Medium for body, JetBrains Mono
for eyebrows/micro-labels). The five signup screens and the newer features (Duels, Beans,
Friends entry points, Badges chips) already use it.

**The four main tabs do not.** Discover, Chats, Feed and Profile are stock Material with
scattered hex (`#F5F5F5` page backgrounds, `#FFFFFF` cards, `#333`/`#666`/`#999` text) —
they read as a different product from the web app and from the Duels tab sitting next to
them.

**The strongest reference is the web app itself**: all four tabs exist fully designed in
Café Quotidien on web (coffeeshop.chat) — stamp avatars, mono uppercase eyebrows
(`01 · identity`), display-serif headings, "Member №" plates, stamp chips for interests,
paper cards with hairline `rule` borders. Engineering wants the mobile tabs to read as the
same product, adapted to native patterns (tab bar, sheets, FAB) — not a pixel copy of web
layouts.

**Binding token sheet:** `docs/design/2026-07-11-mobile-auth-tokens.md` — same rules as the
auth pass: no new colors, both light and dark themes for every screen and state, all color
via the theme roles. Paper's MD3 component set; deliver as theme-role usage + per-screen
`StyleSheet` deltas, not new libraries.

Engineering has every screen and state below built and wired — this prompt requests
**final visuals only**.

## Scope — the tab bar + four tabs (11 screens), mobile only. Nothing else.

### 0. Bottom tab bar (shared)
Five tabs: Discover, Chats, Feed, Duels, Profile (MaterialCommunityIcons). Needs the Café
treatment: paper surface, crema active tint, ink-muted inactive, hairline top rule. Badge
dot treatment for the Duels tab (challenge notifications) and Chats (unread).

### 1. Discover tab — `ActiveUsersScreen`
A scrollable list of nearby active users. States: loading; content; empty ("no one
nearby"); pull-to-refresh. Per-row **UserCard**: avatar, username, distance ("~2 km"),
match percentage, primary trivia-badge chip, and the AddFriend affordance (4 states: none /
requested / incoming accept-decline / friends). A **FilterSheet** (bottom sheet: interests,
gender, age-range filters + apply/clear) and a **UserProfileSheet** (tap a row → profile
preview with bio, interests as stamp chips, badges, rating, actions: chat / add friend /
ignore / report).

### 2. Chats tab — `ConversationsScreen` → `ChatScreen`
- **ConversationsScreen**: conversation rows (avatar, username, last-message preview,
  relative timestamp, unread indicator), empty state, loading. Includes bot conversations
  (TriviaBot, Support) — same row anatomy.
- **ChatScreen**: header (username + badge chip + AddFriend + overflow menu), message
  thread (sent vs received bubbles, timestamps, day separators), MessageInput (text field +
  send; a mic affordance exists behind a feature flag — design it but mark it flag-off).
  States: loading history, empty thread ("say hello"), send-failed.

### 3. Feed tab — `FeedScreen` → `CreatePostScreen` → `PostDetailsScreen`
- **FeedScreen**: title reflects mode ("Local Feed" / "Global Feed"), **PostCard** list
  (avatar, username, relative time, distance line when local, 200-char content, action row:
  heart + count, comment + count, report/delete overflow), create-post entry, empty state,
  pull-to-refresh. Dark mode must be first-class here — this screen drew the founder's
  legibility complaint.
- **CreatePostScreen**: 200-char composer with live counter, one static helper line
  ("Your post is shared based on your profile location — change it any time in Edit
  Profile."), publish action. States: empty/valid/over-limit, submitting.
- **PostDetailsScreen**: the post (same PostCard anatomy), comments list
  (**CommentBubble**: avatar, username, time, text), comment composer (500 chars). States:
  loading, error ("Error loading post"), empty comments.

### 4. Profile tab — `ProfileScreen` → `EditProfileScreen` → `SettingsScreen` → `IgnoredUsersScreen` → `FriendsScreen`
- **ProfileScreen**: identity card (avatar, username, member-since), trivia-badge progress
  cards, navigation entries (Edit Profile, Friends, Settings). Web's identity plate
  (display-serif name, mono "Member №… · est.…") is the reference.
- **EditProfileScreen**: avatar selector, age, gender, bio (20–200 chars with counter),
  interests picker (stamp chips, 3+ required), and the **three-state location selector**
  (GPS / City / Anywhere — radio-style cards; the city option opens a country→city picker;
  this is the just-shipped local↔global switch, give it clear selected-state affordances),
  save button. States: valid/invalid, saving, save-failed.
- **SettingsScreen**: settings rows (SettingsOption anatomy: icon, label, chevron/toggle) —
  account section (email link/verify, password), privacy (ignored users), Friends entry,
  theme toggle, sign-out, delete-account (destructive treatment).
- **IgnoredUsersScreen**: simple list with un-ignore action, empty state.
- **FriendsScreen**: two tabs (Friends / Requests), friend rows (no location/presence —
  profile + badges only), incoming-request rows (accept/decline), empty states for both.

## Constraints (binding)

- **Token sheet is law:** `docs/design/2026-07-11-mobile-auth-tokens.md`. No new colors,
  no new fonts. Custom roles available beyond stock MD3: `cremaText`, `warn`, `warnText`,
  `success`.
- **Both themes, every state.** Light and dark for all 11 screens + tab bar. Dark-mode
  text contrast ≥ AA on every surface (the feed failed this once already).
- **All existing copy is frozen** — reuse the strings verbatim from the current screens;
  do not invent new copy, headings, or microcopy beyond eyebrow labels in the established
  mono style.
- **Native, not a web transplant:** keep RN/Paper componentry (bottom sheets, FAB where it
  already exists, MD3 inputs). Mirror web's *identity* (eyebrows, stamp chips, serif
  display, paper/ink/crema), not its layouts.
- **Existing themed primitives to reuse:** `Eyebrow` (mono uppercase micro-label),
  `WarnCallout` (boxed warn-toned callout), `BadgeChip`, the stamp-chip interest style from
  the auth pass. Accepted deviation stands: Paper's Checkbox can't take the radius-6 square.

## Explicitly out of scope
- The **Duels tab** — already faithful to the design (it is the reference point, not the
  work). Consolidating its private palette (`duelsTheme.ts`) into the shared theme module
  is an engineering task, not design.
- The five auth/onboarding screens (done, 2026-07-11) and the web app.
- Any flow, navigation, copy, or feature changes; the voice-notes UI beyond the flag-off
  mic affordance; per-post location UI (removed deliberately — posts inherit profile
  location).

## Deliverable ask
1. Screen designs for the tab bar + all 11 screens above, covering every listed state, in
   both light and dark themes.
2. Component specs for the shared anatomy pieces — UserCard, ConversationCard, PostCard,
   CommentBubble, MessageBubble (sent/received), SettingsOption, the friend-request row —
   as theme-role mappings (which MD3/custom role paints each part) so engineering can apply
   them without guesswork.
3. A short list of per-screen `StyleSheet` deltas (spacing, radii, hairlines) mirroring the
   format of the 2026-07-11 token sheet, so this pass can be vendored the same way.
