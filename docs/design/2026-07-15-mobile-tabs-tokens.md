# Mobile Main Tabs — token sheet + component specs (React Native / react-native-paper)

> **Vendored from the Claude Design project** (canvas §23, `handoff/mobile-tabs-tokens.md`,
> imported 2026-07-15). **BINDING** for the main-tabs theme implementation — same standing as
> `2026-07-11-mobile-auth-tokens.md` has for the auth screens. Design source:
> `screen-mobile-tabs.jsx` / `Coffeeshop.html` in the canvas project.

Final visuals for the four main tabs + shared bottom tab bar (canvas §23). Same vendoring format as `mobile-auth-tokens.md` — **theme-role usage + per-screen `StyleSheet` deltas, no new libraries, no new colors.** Uses the identical `PaperProvider` theme from the auth pass (light + dark, custom roles `cremaText`/`warn`/`warnText`/`success`, `roundness: 3`, the three-font map). **Duels tab is out of scope** — it's the reference. Android-first: every tappable ≥ 48dp.

Mirrors web's **identity** (mono eyebrows, stamp chips, display headings, paper/ink/crema, "Member №" plate) adapted to native patterns (bottom tab bar, bottom sheets, FAB) — not web layouts.

## 0. Bottom tab bar
Custom bar (not stock `BottomNavigation`): `surface` bg (`--paper-2`), 1px top `outline` hairline, `safe-area-inset-bottom` padding. Five tabs (Discover/Chats/Feed/Duels/Profile, MaterialCommunityIcons). Active = `cremaText` icon+label + 2px `primary` top indicator; inactive = `onSurfaceVariant`/ink-3. Label = `labelSmall` mono uppercase 9px. **Badge dots** (Duels challenges, Chats unread) = 7px `primary` circle with a 2px `surface` ring, top-right of the icon.

## Component specs (role → part)

| Component | Part → role |
|---|---|
| **UserCard** (Discover) | card `surface` + `outline` hairline, radius 18 · avatar = StampAvatar · name `onSurface` display 17 · `BadgeChip` (primary-outline) · dist/match `onSurfaceVariant` mono 10 · Chat `primary`/`onPrimary` · AddFriend (4 states, reused) |
| **ConversationCard** (Chats) | avatar · name `onSurface` display 16 · BOT tag primary-outline stamp · preview `onSurface` if unread else `onSurfaceVariant` · time `onSurfaceVariant` mono 9.5 · unread pill `primary`/`onPrimary` |
| **MessageBubble** | received → `surface` bg + `outline` border + `onSurface`, radius 16 (tl 4) · sent → `primary` bg + `onPrimary`, radius 16 (tr 4) · timestamp `onSurfaceVariant` mono · send-failed → `error` mono line "Not delivered · tap to retry" |
| **PostCard** (Feed) | card `surface`/`outline` radius 18 · avatar sm · name display 16 · time (+ `· ~4 km` when local) `onSurfaceVariant` mono 9.5 · body `onSurface` 14.5 · action row hairline top: heart `primary`, comment `onSurfaceVariant`, counts mono · overflow `onSurfaceVariant` |
| **CommentBubble** | avatar sm · name display 14 · time mono 9.5 · text `onSurface` 13.5 (no bubble fill — inline under name) |
| **SettingsOption** | leading icon `onSurfaceVariant` (destructive → `error`) · label `onSurface` 14.5 · trailing chevron `onSurfaceVariant` OR Switch (`primary` track on) OR stamp badge (`VERIFY` → warnText/warn) · row ≥48dp |
| **friend-request row** | avatar sm · name display 16 · BadgeChip · Accept `primary` + Decline `cs-stamp` ghost (both ≥44/48) · **no location/presence** |

## Per-screen `StyleSheet` deltas

| Screen | Deltas |
|---|---|
| Tab bar | height 56 + safe-area; icon 20; indicator 2px top, 40% inset; badge dot 7px |
| Discover | `FlatList` gap 12; UserCard two-row (identity / actions) so Chat + AddFriend never crowd; Filters as a right-aligned `cs-stamp` above the list; FilterSheet + UserProfileSheet = Paper `Modal`/bottom sheet, radius-top 22, drag handle 44×4 |
| Chats | list rows inside one `Surface` card, 12px side padding, hairline between rows; unread pill minWidth 18 |
| ChatScreen | header 1px bottom rule; bubbles maxWidth 78%; MessageInput pill radius 22, mic icon `opacity .35` (flag-off), send FAB-style `primary` circle 48; day separator = hairline + mono-cap |
| Feed | `FlatList` gap 12; **FAB** bottom-right `right:16 bottom:82` (clears tab bar), 56 circle `primary`, `edit` icon; dark-mode: card `surface` (#241B14) NOT #fff — the legibility fix, body text `onSurface` (#EFE4D0) ≥ AA |
| CreatePost | full-screen; counter `onSurfaceVariant` → `warnText` >180 → `error` over 200; helper = `WarnCallout`-style neutral info box (`surface`/`outline`), pin icon; publish disabled at empty/over |
| PostDetails | post card + comments list; comment composer pill w/ `0/500` mono; error state = `error` ring + Retry ghost |
| Profile | identity plate card centered (avatar lg, display 28 name, mono "MEMBER № · EST." plate); ProgressCard reused; nav rows in one `Surface` |
| EditProfile | age/gender = `SegmentedButtons`/chip rows; bio counter `x/200`; interests stamp chips (3+); **location selector** = 3 radio cards, selected `primary` border + `primaryContainer` bg + filled radio, city row shows "Lisbon, Portugal ›" and opens country→city picker |
| Settings | grouped `Surface` lists w/ mono-cap section labels; delete row in an `error`-bordered group; theme toggle = Switch |
| IgnoredUsers | row + Un-ignore `cs-stamp`; empty state dashed well |
| Friends | Friends/Requests = chip tabs; friend row → Message; request row → Accept/Decline; both empty states |

## Judgment calls
1. **Dark feed = the fix.** Every PostCard/surface uses `surface`/`onSurface` roles, never `#fff`/`#333`. Verified body text ≥ AA on dark card. This is the founder's PR-#91 complaint closed visually.
2. **UserCard is two rows** (identity line, then Chat + AddFriend) — at 390px a one-line card can't hold avatar + name + badge + match + Chat + AddFriend without crowding (same lesson as the challenge-affordance pass).
3. **FAB stays** on Feed (create post) since it already exists in the build; positioned to clear the 56+safe-area tab bar.
4. **Tab bar is custom**, not `BottomNavigation`, so the crema active-tint + hairline + badge-dot treatment is exact; still MD-standard height/behavior.
5. Frozen copy reused verbatim (CreatePost helper line, empty-state strings, "MEMBER №…" plate); only mono eyebrow labels added, per the established style.

Renders: `ref/53-…` onward. Coverage: tab bar + all 11 screens, every listed state, light + dark.
