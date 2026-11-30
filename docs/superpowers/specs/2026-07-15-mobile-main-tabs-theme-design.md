# Mobile Main Tabs — Café Quotidien Theme Implementation — Design Spec

**Date:** 2026-07-15
**Status:** Approved design (founder ran the Claude Design pass and instructed "Implement:
Coffeeshop.html"); this spec is the engineering decomposition.
**Decision owner:** muntasir (founder)
**Binding visual reference:** `docs/design/2026-07-15-mobile-tabs-tokens.md` (vendored from the
canvas project's `handoff/mobile-tabs-tokens.md`, §23). Where this spec and the token sheet
disagree, **the token sheet wins**.

---

## 1. Goal & Context

Founder beta observation #8 (2026-07-14): the Duels tab follows the web design faithfully; the
other four tabs don't. Root cause: the Café Quotidien pass only ever covered the five
auth/onboarding screens. This sub-project applies the newly-designed pass to the **bottom tab
bar + the 11 screens of the Discover, Chats, Feed and Profile tabs**, exactly per the vendored
token sheet — closing the last visual gap between mobile and the web app.

### Success criteria
- All 11 screens + the tab bar render per the token sheet in **both** light and dark themes.
- `grep -nE '#[0-9A-Fa-f]{3,8}'` over every file this project touches returns **nothing** —
  the remaining legacy hex in the four tabs is eliminated (the theme module itself is the only
  place hex lives).
- Dark-mode body text on cards is ≥ AA (the feed-legibility complaint closed visually).
- No behavior, copy, navigation or API changes — frozen strings reused verbatim; the only new
  text is mono eyebrow labels per the established style.
- Existing mobile Jest suites stay green; `tsc` gains no new errors; lint 0 errors.
- Emulator walkthrough: every screen visited in both themes; tappables ≥ 48dp spot-checked.

## 2. Architecture

**No theme-module changes.** The existing `mobile/src/theme/cafeQuotidien.ts` (light + dark,
custom roles, fonts, `roundness: 3`) already carries everything the sheet uses.

**One new component:** a custom bottom tab bar (`mobile/src/components/CafeTabBar.tsx`) passed
to the existing `Tab.Navigator` via `tabBar` — per sheet §0 (surface bg, hairline, crema active
indicator, mono labels, badge dots for Chats unread / Duels challenges). It must preserve the
navigator's existing badge/notification wiring.

**Component restyles (shared, sheet "Component specs" table):** `UserCard`,
`ConversationCard`, `MessageBubble`, `PostCard`, `CommentBubble`, `SettingsOption`, the
friend/request rows in `FriendsScreen`, plus the smaller pieces they pull in
(`MatchPercentage`, `FilterSheet`, `UserProfileSheet`, `ProfileHeader`, `ProfileSection`,
`InterestsSelector`, `AvatarSelector`, `ClickableStarRating`, `PostActions` — all currently
carrying legacy hex).

**Screen deltas (sheet "Per-screen StyleSheet deltas" table):** `ActiveUsersScreen`,
`ConversationsScreen`, `ChatScreen`, `FeedScreen`, `CreatePostScreen`, `PostDetailsScreen`,
`ProfileScreen`, `EditProfileScreen`, `SettingsScreen`, `IgnoredUsersScreen`, `FriendsScreen`.

**Reused primitives:** `Eyebrow`, `WarnCallout`, `BadgeChip`, the stamp-chip style from the
auth pass. StampAvatar semantics for avatars per the sheet.

## 3. Constraints (binding)

- **Token sheet is law**; no new colors, no new fonts, no new libraries.
- All color via `useAppTheme()` — zero hex outside the theme module in touched files.
- Every tappable ≥ 48dp (Android-first).
- **Duels tab untouched** — it is the design reference. (See out-of-scope for `duelsTheme.ts`.)
- Frozen copy verbatim; eyebrow labels are the only additions.
- No navigation-structure changes; the custom tab bar is a drop-in `tabBar` replacement.

## 4. Error handling / risk
- The custom tab bar is the riskiest piece (replaces stock navigation chrome): it must keep
  accessibility roles/labels for each tab, the badge behavior, and safe-area handling. If a
  parity gap emerges that the sheet doesn't answer, stop and surface it rather than invent.
- Screens with recent functional work (`FeedScreen`, `PostDetailsScreen`, `EditProfileScreen`,
  `CreatePostScreen`) have passing behavior tests — restyles must not alter the props/testIDs
  those tests pin (`edit-profile-save` etc.).

## 5. Testing
- Existing mobile suites stay green (`locationEditing`, `postLikes`, `audioHooks`, etc. — they
  render several of these screens and will catch structural breakage).
- New light render checks only where a screen previously had none and gets a structural change
  (the tab bar: renders 5 tabs, active-tab state, badge dot when count > 0).
- The hex-grep gate per touched file is part of each task's definition of done.
- Emulator walkthrough both themes at the end; screenshots archived in the task report.

## 6. Duels palette consolidation (added 2026-07-15 — deferral resolved)
The founder ran the Duels-dark design pass the same day; its sheet is vendored at
`docs/design/2026-07-15-mobile-duels-dark-tokens.md` (**binding** for this part). Scope:
retire `duelsTheme.ts` — every constant becomes a shared-theme role read except a 7-value
`duelTokens(theme)` derived set (`ink3`, `cremaDeep`, four dark soft-tints, lifted pine stamp);
light mode stays pixel-faithful (hex-confirmed in the sheet); dark mode follows the web dark
Duels renders, plus the sheet's two dark deltas (stamp `outline` ring, elevation-as-border).
`DuelsHubScreen` + `DuelScreen` palette only — no layout/copy/flow changes.

## 7. Out of scope (YAGNI)
- Web, auth/onboarding screens, any flow/copy/feature changes, the flag-off voice UI beyond
  the mic-at-35%-opacity treatment the sheet specifies.
- Wiring live tab-badge counts (Duels pending / Chats unread) — mobile never had the web-only
  PR #81 wiring; the tab bar renders the dot from the standard `tabBarBadge` option and the
  count wiring is a logged follow-up.
