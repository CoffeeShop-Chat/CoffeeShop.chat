# Mobile Main Tabs — Café Quotidien Theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the Café Quotidien design to the mobile bottom tab bar + the 11 screens of the Discover, Chats, Feed and Profile tabs, exactly per the vendored token sheet — eliminating all legacy hardcoded hex in those tabs.

**Architecture:** No theme-module changes — the existing `PaperProvider` theme (light+dark, custom roles, fonts, `roundness: 3`) already carries everything. One new component (`CafeTabBar`, a drop-in `tabBar` for the existing `Tab.Navigator`); the rest is restyling existing components and screens to theme roles + the sheet's StyleSheet deltas. Visual truth lives in the sheet, not in this plan.

**Tech Stack:** React Native 0.82, react-native-paper (MD3), React Navigation bottom-tabs v7, react-native-safe-area-context, MaterialCommunityIcons, Jest + react-test-renderer.

**Binding visual reference (read it in every task):** `docs/design/2026-07-15-mobile-tabs-tokens.md` — where this plan and the sheet disagree, **the sheet wins**. Spec: `docs/superpowers/specs/2026-07-15-mobile-main-tabs-theme-design.md`.

## Global Constraints

- **Branch:** all tasks commit to `feat/mobile-tabs-theme`. Run `git branch --show-current` before starting AND before every commit — a concurrent Claude session has shared this checkout before; wrong branch → STOP and report.
- **NEVER `git add <directory>`, `-A`, or `.`** — explicit file paths only. `docs/10_governance/legal-review-package_2026-07-07.md` (founder's untracked file) must never be staged.
- **Restyle only — zero behavior change:** no navigation-structure, copy, prop-shape, API, or logic changes. Frozen strings verbatim; the only new text is mono eyebrow labels per the established style. Existing `testID`s (e.g. `edit-profile-save`) must survive.
- **All color via `useAppTheme()`** (`mobile/src/theme/cafeQuotidien.ts`; custom roles `cremaText`/`warn`/`warnText`/`success`). **Per-task gate:** `grep -nE '#[0-9A-Fa-f]{3,8}' <every touched file>` returns nothing.
- **Duels:** Tasks 1–4 do not touch `DuelsHubScreen`, `DuelScreen`, or `duelsTheme.ts`. Task 5 retires `duelsTheme.ts` per its own binding sheet `docs/design/2026-07-15-mobile-duels-dark-tokens.md` — palette only, zero layout/copy/flow changes.
- Every tappable ≥ 48dp (Android-first). Both themes on every screen; dark body text on cards ≥ AA.
- **Badge dots:** `CafeTabBar` renders the sheet's badge-dot treatment from the standard React Navigation `options.tabBarBadge` contract. Wiring live counts (Duels pending / Chats unread) is a logged follow-up — mobile never had PR #81's web-only wiring, and adding it would be a behavior change.
- **Reused primitives:** `Eyebrow`, `WarnCallout`, `BadgeChip`, the auth pass's stamp-chip style. Read `mobile/src/components/ui/Eyebrow.tsx` for the mono-label idiom (font family, letter-spacing) before styling any mono text.
- **Test commands / baselines:** `cd mobile && npm test` → 17 suites, ONLY `__tests__/App.test.tsx` (AsyncStorage, pre-existing) may fail; 94+ tests pass. `npx tsc --noEmit` → exactly 3 pre-existing errors (AudioPlayer.tsx, MessageBubble.tsx:99, AppNavigator.tsx vector-icons d.ts — none may be added). `npm run lint` → 0 errors.
- Current hex inventory (must reach zero in touched files): FriendsScreen 8, UserProfileSheet 8, SettingsScreen 6, IgnoredUsersScreen 6, ConversationsScreen 6, SettingsOption 6, ProfileHeader 6, FilterSheet 6, ConversationCard 6, ActiveUsersScreen 5, AppNavigator 5, ProfileSection 5, MatchPercentage 5, InterestsSelector 5, ProfileScreen 4, EditProfileScreen 4, ChatScreen 4, UserCard 4, ClickableStarRating 3, BadgeProgress 3, CreatePostScreen 2, AvatarSelector 2, EmailVerificationBanner 1.

---

### Task 1: CafeTabBar (custom bottom tab bar)

**Files:**
- Create: `mobile/src/components/CafeTabBar.tsx`
- Modify: `mobile/src/navigation/AppNavigator.tsx` (~lines 100–128: `MainTabNavigator`)
- Test: `mobile/src/components/CafeTabBar.test.tsx` (create)

**Interfaces:**
- Consumes: React Navigation's `BottomTabBarProps` (`state`, `descriptors`, `navigation`, `insets`); `useAppTheme()`.
- Produces: `CafeTabBar` default-exported component, wired as `<Tab.Navigator tabBar={props => <CafeTabBar {...props} />}>`. Later tasks rely on nothing from it.

Sheet §0 (verbatim requirement): *Custom bar (not stock `BottomNavigation`): `surface` bg, 1px top `outline` hairline, safe-area-inset-bottom padding. Active = `cremaText` icon+label + 2px `primary` top indicator; inactive = `onSurfaceVariant`. Label = labelSmall mono uppercase 9px. Badge dots = 7px `primary` circle with 2px `surface` ring, top-right of the icon.* Deltas: *height 56 + safe-area; icon 20; indicator 2px top, centered with 40% total horizontal inset; badge dot 7px.*

- [ ] **Step 1: Write the failing test** — `mobile/src/components/CafeTabBar.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, Text} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import CafeTabBar from './CafeTabBar';

// Minimal React Navigation BottomTabBarProps stand-in: 3 routes, index 1 active,
// one route carrying a tabBarBadge (the dot contract).
const routes = [
  {key: 'discover-1', name: 'Discover'},
  {key: 'chats-1', name: 'Chats'},
  {key: 'duels-1', name: 'Duels'},
];
const makeProps = (overrides: Record<string, any> = {}) => ({
  state: {index: 1, routes},
  insets: {bottom: 0, top: 0, left: 0, right: 0},
  navigation: {emit: jest.fn(() => ({defaultPrevented: false})), navigate: jest.fn()},
  descriptors: Object.fromEntries(
    routes.map(r => [
      r.key,
      {
        options: {
          tabBarLabel: r.name,
          tabBarIcon: ({color, size}: {color: string; size: number}) => null,
          ...(r.name === 'Duels' ? {tabBarBadge: 2} : {}),
        },
      },
    ]),
  ),
  ...overrides,
});

const render = async (props: any) => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <CafeTabBar {...props} />
      </PaperProvider>,
    );
  });
  return tree;
};

describe('CafeTabBar', () => {
  it('renders one tab per route with accessibility role/state', async () => {
    const tree = await render(makeProps());
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    expect(tabs).toHaveLength(3);
    expect(tabs[1].props.accessibilityState).toMatchObject({selected: true});
    expect(tabs[0].props.accessibilityState).toMatchObject({selected: false});
  });

  it('navigates on press of an inactive tab', async () => {
    const props = makeProps();
    const tree = await render(props);
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    await act(async () => tabs[2].props.onPress());
    expect(props.navigation.navigate).toHaveBeenCalledWith('Duels');
  });

  it('renders a badge dot only for routes with tabBarBadge set', async () => {
    const tree = await render(makeProps());
    const dots = tree.root.findAll(n => n.props.testID === 'cafe-tab-badge');
    expect(dots).toHaveLength(1);
  });

  it('uppercases labels', async () => {
    const tree = await render(makeProps());
    const labels = tree.root
      .findAllByType(Text)
      .map(n => n.props.children)
      .filter(c => typeof c === 'string');
    expect(labels).toContain('DISCOVER');
  });
});
```

- [ ] **Step 2: Run it and watch it fail.** `cd mobile && npx jest src/components/CafeTabBar.test.tsx` → module not found.

- [ ] **Step 3: Implement** `mobile/src/components/CafeTabBar.tsx`. Complete implementation (verify the mono `fontFamily` constant against `Eyebrow.tsx` and adjust if it differs):

```tsx
import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {useAppTheme} from '@/theme/cafeQuotidien';

/**
 * Café Quotidien bottom tab bar (design sheet §0). Custom rather than Paper's
 * BottomNavigation so the crema active tint, hairline, top indicator and badge
 * dots are exact. Drop-in for Tab.Navigator's `tabBar` prop: consumes the
 * standard state/descriptors/navigation contract, including
 * `options.tabBarBadge` for the notification dot.
 */
export default function CafeTabBar({state, descriptors, navigation, insets}: BottomTabBarProps) {
  const theme = useAppTheme();

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.outline,
          paddingBottom: insets.bottom,
        },
      ]}>
      {state.routes.map((route, index) => {
        const {options} = descriptors[route.key];
        const focused = state.index === index;
        const label =
          typeof options.tabBarLabel === 'string' ? options.tabBarLabel : route.name;
        const color = focused ? theme.colors.cremaText : theme.colors.onSurfaceVariant;

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            navigation.navigate(route.name as never);
          }
        };

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{selected: focused}}
            accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
            onPress={onPress}
            style={styles.tab}>
            {focused && (
              <View style={[styles.indicator, {backgroundColor: theme.colors.primary}]} />
            )}
            <View style={styles.iconWrap}>
              {options.tabBarIcon?.({focused, color, size: 20})}
              {options.tabBarBadge != null && (
                <View
                  testID="cafe-tab-badge"
                  style={[
                    styles.badgeDot,
                    {backgroundColor: theme.colors.primary, borderColor: theme.colors.surface},
                  ]}
                />
              )}
            </View>
            <Text style={[styles.label, {color}]}>{label.toUpperCase()}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    height: 56,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    left: '20%',
    right: '20%',
    height: 2,
  },
  iconWrap: {
    // Room for the badge dot to sit top-right of the icon.
    padding: 2,
  },
  badgeDot: {
    position: 'absolute',
    top: 0,
    right: -2,
    width: 7,
    height: 7,
    borderRadius: 4,
    borderWidth: 2,
  },
  label: {
    // Mono micro-label per the sheet — same family the Eyebrow primitive uses.
    fontFamily: 'JetBrainsMono-Regular',
    fontSize: 9,
    letterSpacing: 0.8,
    marginTop: 2,
  },
});
```

Note on `height: 56` + `paddingBottom: insets.bottom`: the bar's content row is 56; safe-area padding extends below it — match the sheet ("height 56 + safe-area"). If the fixed height clips on devices with insets, switch to `minHeight: 56` and report it.

- [ ] **Step 4: Wire it** in `mobile/src/navigation/AppNavigator.tsx`: import `CafeTabBar`, add `tabBar={props => <CafeTabBar {...props} />}` to `<Tab.Navigator>`, and delete the now-dead `tabBarActiveTintColor: '#6F4E37'` / `tabBarInactiveTintColor: '#999'` lines (2 of the file's 5 hex). The `tabBarIcon` mapping in `screenOptions` stays — CafeTabBar consumes it via `descriptors`. Sweep the file's remaining hex to theme roles (its stack headers, if any use hex).

- [ ] **Step 5: Green + gates.** `npx jest src/components/CafeTabBar.test.tsx` → 4/4. Full `npm test` (only the pre-existing App.test.tsx failure). `npx tsc --noEmit` (3 pre-existing only). `npm run lint` 0 errors. `grep -nE '#[0-9A-Fa-f]{3,8}' src/components/CafeTabBar.tsx src/navigation/AppNavigator.tsx` → nothing.

- [ ] **Step 6: Commit:**

```bash
git add mobile/src/components/CafeTabBar.tsx mobile/src/components/CafeTabBar.test.tsx mobile/src/navigation/AppNavigator.tsx
git commit -m "feat(mobile): Café Quotidien custom tab bar (crema indicator, mono labels, badge dots)"
```

---

### Task 2: Discover + Chats tabs

**Files (modify only — no new files, no prop-shape changes):**
- Screens: `mobile/src/screens/main/ActiveUsersScreen.tsx`, `ConversationsScreen.tsx`, `ChatScreen.tsx`
- Components: `mobile/src/components/UserCard.tsx`, `ConversationCard.tsx`, `MessageBubble.tsx`, `MessageInput.tsx`, `FilterSheet.tsx`, `UserProfileSheet.tsx`, `MatchPercentage.tsx`

**Interfaces:** consumes `useAppTheme()` + the primitives (`Eyebrow`, `BadgeChip`); produces nothing later tasks rely on.

Requirements = the sheet's rows, verbatim (Read the sheet first):
- **UserCard**: card `surface` + `outline` hairline, radius 18 · StampAvatar · name `onSurface` display 17 · `BadgeChip` · dist/match `onSurfaceVariant` mono 10 · Chat `primary`/`onPrimary` · AddFriend reused. **Two-row layout** (identity row, then actions row) per judgment call 2.
- **ConversationCard**: name `onSurface` display 16 · BOT tag primary-outline stamp · preview `onSurface` if unread else `onSurfaceVariant` · time mono 9.5 · unread pill `primary`/`onPrimary`, minWidth 18.
- **MessageBubble**: received `surface` + `outline` border + `onSurface` radius 16 (tl 4); sent `primary` + `onPrimary` radius 16 (tr 4); timestamp mono; send-failed `error` mono "Not delivered · tap to retry" (only if that state/copy already exists — do NOT add new copy otherwise).
- **Screens**: Discover FlatList gap 12, Filters as right-aligned stamp above the list, sheets radius-top 22 + 44×4 drag handle; Chats rows in one `Surface` card, hairline separators; ChatScreen header bottom rule, bubbles maxWidth 78%, input pill radius 22, mic `opacity .35`, send = `primary` circle 48, day separator hairline + mono-cap.

- [ ] **Step 1:** Read the sheet + `Eyebrow.tsx`; restyle the 7 components/3 screens above. Colors → theme roles only; layout deltas per the sheet. `MessageBubble.tsx` carries a pre-existing `tsc` error at line 99 — do not fix or worsen it (styling only).
- [ ] **Step 2: Gates.** `grep -nE '#[0-9A-Fa-f]{3,8}'` on all 10 files → nothing. Full `npm test` (postLikes/locationEditing suites render some of these — they must stay green with zero test edits; if a test breaks, your restyle changed structure/props it shouldn't have). `tsc` (3 pre-existing only), lint 0.
- [ ] **Step 3: Commit** (explicit paths, all 10 files):

```bash
git add mobile/src/screens/main/ActiveUsersScreen.tsx mobile/src/screens/main/ConversationsScreen.tsx mobile/src/screens/main/ChatScreen.tsx mobile/src/components/UserCard.tsx mobile/src/components/ConversationCard.tsx mobile/src/components/MessageBubble.tsx mobile/src/components/MessageInput.tsx mobile/src/components/FilterSheet.tsx mobile/src/components/UserProfileSheet.tsx mobile/src/components/MatchPercentage.tsx
git commit -m "style(mobile): Café Quotidien pass — Discover + Chats tabs"
```

---

### Task 3: Feed tab

**Files (modify only):**
- Screens: `mobile/src/screens/main/FeedScreen.tsx`, `CreatePostScreen.tsx`, `PostDetailsScreen.tsx`
- Components: `mobile/src/components/PostCard.tsx`, `CommentBubble.tsx`, `PostActions.tsx`, `EmailVerificationBanner.tsx`

**Interfaces:** consumes `useAppTheme()` + `WarnCallout`; produces nothing later tasks rely on.

These files are already hex-free (except CreatePostScreen 2, EmailVerificationBanner 1) but NOT yet on the design — apply the sheet's deltas:
- **PostCard**: card `surface`/`outline` radius 18 · name display 16 · time (+ `· ~4 km` when local, using the existing distance data only) mono 9.5 · body `onSurface` 14.5 · action row hairline top: heart `primary`, comment `onSurfaceVariant`, counts mono.
- **CommentBubble**: inline (no bubble fill) — avatar sm, name display 14, time mono 9.5, text `onSurface` 13.5.
- **FeedScreen**: FlatList gap 12; FAB `right:16 bottom:82`, 56 circle `primary`, `edit` icon (only restyle/reposition the existing create-post affordance — do not add a FAB if none exists; if the current entry point is not a FAB, convert it per the sheet since that IS the designed treatment, but keep the same onPress target).
- **CreatePostScreen**: counter `onSurfaceVariant` → `warnText` >180 → `error` over 200; helper line becomes the neutral info box (`surface`/`outline`, pin icon) with the SAME frozen string; publish disabled at empty/over (existing behavior — style only). Kill its 2 remaining hex.
- **PostDetailsScreen**: comment composer pill with `0/500` mono counter; error state `error` ring + Retry ghost (existing retry affordance restyled; do not add new behavior).
- Dark mode is the acceptance case: dark card = `surface`, body = `onSurface`, ≥ AA.

- [ ] **Step 1:** Read the sheet; apply. Existing behavior tests (`postLikes.test.tsx`, `locationEditing.test.tsx`) pin props/testIDs on these screens — zero test edits allowed.
- [ ] **Step 2: Gates.** hex-grep on all 7 files → nothing; full `npm test`; `tsc`; lint.
- [ ] **Step 3: Commit:**

```bash
git add mobile/src/screens/main/FeedScreen.tsx mobile/src/screens/main/CreatePostScreen.tsx mobile/src/screens/main/PostDetailsScreen.tsx mobile/src/components/PostCard.tsx mobile/src/components/CommentBubble.tsx mobile/src/components/PostActions.tsx mobile/src/components/EmailVerificationBanner.tsx
git commit -m "style(mobile): Café Quotidien pass — Feed tab (dark-mode legibility by design)"
```

---

### Task 4: Profile tab

**Files (modify only):**
- Screens: `mobile/src/screens/main/ProfileScreen.tsx`, `EditProfileScreen.tsx`, `SettingsScreen.tsx`, `IgnoredUsersScreen.tsx`, `FriendsScreen.tsx`
- Components: `mobile/src/components/ProfileHeader.tsx`, `ProfileSection.tsx`, `SettingsOption.tsx`, `InterestsSelector.tsx`, `AvatarSelector.tsx`, `ClickableStarRating.tsx`, `BadgeProgress.tsx`

**Interfaces:** consumes `useAppTheme()` + primitives; produces nothing later tasks rely on.

Sheet rows, verbatim (Read the sheet first):
- **Profile**: identity plate card centered — avatar lg, display 28 name, mono "MEMBER № · EST." plate (reuse web's wording pattern only if the mobile screen already shows member/est info; otherwise the plate styles the EXISTING identity content — no new data fetches).
- **EditProfile**: age/gender as `SegmentedButtons`/chip rows (restyle of existing inputs — the age field's raw-number semantics must not change); bio counter `x/200`; interests stamp chips (3+ rule already enforced — style only); **location selector** = 3 radio cards, selected `primary` border + `primaryContainer` bg + filled radio, city row "…, … ›" opening the existing picker. `testID="edit-profile-save"` survives.
- **SettingsOption**: leading icon `onSurfaceVariant` (destructive `error`) · label `onSurface` 14.5 · trailing chevron/Switch/stamp badge (`VERIFY` → warnText/warn) · ≥48dp.
- **Settings**: grouped `Surface` lists, mono-cap section labels; delete row in an `error`-bordered group.
- **IgnoredUsers**: Un-ignore as `cs-stamp` ghost; dashed-well empty state.
- **Friends**: Friends/Requests chip tabs; request row Accept `primary` + Decline stamp ghost (≥44/48); no location/presence anywhere (existing rule — verify the restyle doesn't surface any).

- [ ] **Step 1:** Read the sheet; apply across the 12 files.
- [ ] **Step 2: Gates.** hex-grep on all 12 files → nothing; full `npm test` (locationEditing renders EditProfileScreen — zero test edits); `tsc`; lint.
- [ ] **Step 3: Commit:**

```bash
git add mobile/src/screens/main/ProfileScreen.tsx mobile/src/screens/main/EditProfileScreen.tsx mobile/src/screens/main/SettingsScreen.tsx mobile/src/screens/main/IgnoredUsersScreen.tsx mobile/src/screens/main/FriendsScreen.tsx mobile/src/components/ProfileHeader.tsx mobile/src/components/ProfileSection.tsx mobile/src/components/SettingsOption.tsx mobile/src/components/InterestsSelector.tsx mobile/src/components/AvatarSelector.tsx mobile/src/components/ClickableStarRating.tsx mobile/src/components/BadgeProgress.tsx
git commit -m "style(mobile): Café Quotidien pass — Profile tab"
```

---

### Task 5: Duels palette consolidation (retire `duelsTheme.ts`)

**Binding sheet for this task:** `docs/design/2026-07-15-mobile-duels-dark-tokens.md` — read it
first; it contains the complete constant→role mapping table, the dark values with AA numbers,
and the `duelTokens` code.

**Files:**
- Delete: `mobile/src/screens/main/duelsTheme.ts`
- Create: `mobile/src/theme/duelTokens.ts` (the sheet's §3 `duelTokens(theme)` derived set — 7 values, both themes — plus the `STAMP_TINTS`/`stampTint`/`initialOf` helpers migrated from the old file, with `stampPine` swapping by theme and the other five tints held per sheet §2b)
- Modify: `mobile/src/screens/main/DuelsHubScreen.tsx`, `mobile/src/screens/main/DuelScreen.tsx` (replace every `cafe.*`/import of `duelsTheme` with `useAppTheme()` role reads or `duelTokens(theme)` per the sheet's mapping table)
- Test: `mobile/src/theme/duelTokens.test.ts` (create)

**Interfaces:**
- Consumes: `useAppTheme()`; the sheet's §1 mapping table (which role replaces which constant) and §3 code.
- Produces: `duelTokens(theme: AppTheme)` returning `{ink3, cremaDeep, cremaSoft, successSoft, warnSoft, dangerSoft, stampPine}`; `stampTint(name, isBot?)`/`initialOf(name)` re-exported from the new module.

- [ ] **Step 1: Write the failing test** — `mobile/src/theme/duelTokens.test.ts`:

```ts
import {cafeLightTheme, cafeDarkTheme} from './cafeQuotidien';
import {duelTokens, stampTint, initialOf} from './duelTokens';

describe('duelTokens', () => {
  it('light values are pixel-faithful to the retired duelsTheme palette', () => {
    const t = duelTokens(cafeLightTheme);
    expect(t).toEqual({
      ink3: '#8A7867', cremaDeep: '#A24A2A', cremaSoft: '#F3E1D6',
      successSoft: '#E4E8D7', warnSoft: '#F3E6CE', dangerSoft: '#F1DAD5',
      stampPine: '#3C5148',
    });
  });
  it('dark values match the vendored sheet', () => {
    const t = duelTokens(cafeDarkTheme);
    expect(t).toEqual({
      ink3: '#9E8C77', cremaDeep: '#C4623A', cremaSoft: '#3B2A20',
      successSoft: '#2E3423', warnSoft: '#38301F', dangerSoft: '#382019',
      stampPine: '#415850',
    });
  });
  it('stampTint is deterministic and swaps only pine by theme', () => {
    expect(stampTint('SameName', false, cafeLightTheme)).toBe(stampTint('SameName', false, cafeLightTheme));
    expect(stampTint('AnyBot', true, cafeLightTheme)).toBe(cafeLightTheme.colors.primary);
    expect(initialOf('  hello')).toBe('H');
  });
});
```

(Adjust `stampTint`'s signature per your migration — the assertions' intent is binding: determinism, bot→primary, theme-aware pine.)

- [ ] **Step 2: Run it and watch it fail.** `cd mobile && npx jest src/theme/duelTokens.test.ts` → module not found.
- [ ] **Step 3: Implement** `mobile/src/theme/duelTokens.ts` from sheet §3 (typed against `AppTheme`; detect dark via `theme.dark`), migrating `STAMP_TINTS`/`stampTint`/`initialOf` with pine theme-swapped. Then convert both Duels screens: each `cafe.X` → the sheet §1 role (e.g. `cafe.paper`→`theme.colors.background`, `cafe.ink`→`theme.colors.onSurface`, `cafe.rule`→`theme.colors.outline`, `cafe.onCrema`→`theme.colors.onPrimary`, custom roles for success/warn) or `duelTokens(theme).X` for the 7 derived values. Apply sheet §2c: Duels `Surface`s `elevation={0}` + 1px `outline` border; stamp avatars gain a 1px `outline` ring **in dark only**. Delete `duelsTheme.ts`.
- [ ] **Step 4: Green + gates.** `npx jest src/theme/duelTokens.test.ts` → pass. `grep -rn "duelsTheme" mobile/src` → nothing. `grep -nE '#[0-9A-Fa-f]{3,8}' mobile/src/screens/main/DuelsHubScreen.tsx mobile/src/screens/main/DuelScreen.tsx` → nothing (hex now lives only in `theme/` modules). Full `npm test`; `tsc` (3 pre-existing only); lint 0.
- [ ] **Step 5: Commit:**

```bash
git add mobile/src/theme/duelTokens.ts mobile/src/theme/duelTokens.test.ts mobile/src/screens/main/DuelsHubScreen.tsx mobile/src/screens/main/DuelScreen.tsx
git rm mobile/src/screens/main/duelsTheme.ts
git commit -m "feat(mobile): Duels follows the theme toggle — duelsTheme.ts retired onto shared roles + duelTokens"
```

---

### Task 6: Sweep, emulator walkthrough (both themes), docs

**Files:**
- Modify: `CLAUDE.md` (mobile section), `docs/00_overview/04_roadmap.md`, `docs/01_development/02_repo_structure.md` (new `CafeTabBar.tsx`), `docs/01_development/05_mobile_app.md`
- No code changes expected; fix-forward only if the walkthrough finds visual defects.

- [ ] **Step 1: Whole-scope hex sweep.** `cd mobile/src && grep -rnE '#[0-9A-Fa-f]{3,8}' --include='*.tsx' --include='*.ts' . | grep -v 'theme/' | grep -v '.test.'` — expected: **empty** (hex now lives ONLY in `theme/cafeQuotidien.ts` and `theme/duelTokens.ts`; `duelsTheme.ts` is deleted). Anything remaining → fix now if in scope, report if not.
- [ ] **Step 2: Emulator walkthrough, BOTH themes.** Boot the AVD, build (`npm run android`), and visit: every tab (bar treatment + active indicator), Discover (+ filter sheet + profile sheet), Chats list + a chat thread, Feed + create + details, Profile + Edit + Settings + Ignored + Friends, **and Duels hub + a gameplay screen — confirming Duels now follows the dark toggle with light mode visually unchanged**. Toggle dark theme and repeat everything. Capture screenshots per screen per theme to the scratchpad and record paths in the report. Spot-check ≥48dp tappables and dark-card body contrast. Do NOT flip `USE_PRODUCTION_SERVER` unless needed for data; if flipped, revert before committing (verify with `git diff`).
- [ ] **Step 3: Docs.** CLAUDE.md mobile section: main tabs now themed; `CafeTabBar` noted; `duelsTheme.ts` gone → `theme/duelTokens.ts`; badge-dot wiring follow-up recorded. Roadmap: main-tabs theme + Duels consolidation shipped; tab-badge-count wiring follow-up. Repo structure + mobile-app doc: the new component + theme module.
- [ ] **Step 4: Final gates.** Full `cd mobile && npm test`, `tsc`, lint — same baselines. Root `npm test` untouched by this work but run once (baseline 98 files / 607 tests) to be sure nothing server-side was accidentally touched.
- [ ] **Step 5: Commit:**

```bash
git add CLAUDE.md docs/00_overview/04_roadmap.md docs/01_development/02_repo_structure.md docs/01_development/05_mobile_app.md
git commit -m "docs: mobile main-tabs Café Quotidien pass — walkthrough evidence + follow-ups"
```
