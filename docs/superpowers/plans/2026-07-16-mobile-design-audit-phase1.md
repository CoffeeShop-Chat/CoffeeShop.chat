# Mobile Design-Audit Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the mechanical design-audit findings — café elevation colors, safe-area insets, broken avatar tiles, tab indicator, emoji→icons (PR A) and console-error hygiene, duel-answer wedge, force-bot duels (PR B).

**Architecture:** Two independent branches off `main`. PR A (`fix/mobile-design-audit-visual`) is mobile-first with one small server change (PNG variant on the avatar proxy). PR B (`fix/mobile-design-audit-behavior`) touches the mobile error paths plus a `shared` schema + `server` route change for force-bot duels. PR B rebases on main after PR A merges (both touch `DuelScreen.tsx` in different regions).

**Tech Stack:** React Native 0.7x + react-native-paper (MD3), react-native-safe-area-context (already a dep via React Navigation), react-native-vector-icons/MaterialCommunityIcons (already used by the tab navigator), jest + react-test-renderer (mobile), vitest + supertest (server, needs the `geowhisper_test` DB).

**Spec:** `docs/superpowers/specs/2026-07-16-mobile-design-audit-phase1-design.md`

## Global Constraints

- **No new dependencies** (mobile or server). Icons come from `react-native-vector-icons/MaterialCommunityIcons`, already installed.
- **No hardcoded hex outside `mobile/src/theme/`** (repo convention). New color values land only in `cafeQuotidien.ts` / `duelTokens.ts`.
- **Every tappable ≥ 48dp** (Android-first rule from the token sheets).
- **Frozen copy untouched** — do not edit user-facing strings that exist today except where a task explicitly shows new copy.
- **Mobile commands run from `mobile/`**: test = `npm test`, lint = `npm run lint` (the `ESLINT_USE_FLAT_CONFIG=false` prefix is inside the script), typecheck = `npx tsc --noEmit` (no package script exists — run npx directly).
- **Server tests**: `npm test` from repo root (requires the `geowhisper_test` DB; `bash scripts/setup-test-db.sh` if missing).
- **Docs are part of done** — each PR's final task updates CLAUDE.md / `mobile/README.md` / `docs/01_development/06_api_and_websocket.md` as specified.
- Commit messages end with `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.

---

# PR A — `fix/mobile-design-audit-visual`

### Task 1: Café elevation ramp

**Files:**
- Modify: `mobile/src/theme/cafeQuotidien.ts` (both theme objects)
- Test: `mobile/src/theme/cafeQuotidien.test.ts` (extend existing)

**Interfaces:**
- Produces: `cafeLightTheme.colors.elevation` / `cafeDarkTheme.colors.elevation` objects (`level0`–`level5`). Consumed automatically by `adaptNavigationTheme` (`AppNavigator.tsx:236` uses `elevation.level2` for the nav `card`), Paper `Menu`, `Dialog`, elevated `Surface`s. No other task depends on this shape.

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull && git checkout -b fix/mobile-design-audit-visual
```

- [ ] **Step 2: Write the failing test** — append to the `describe` block in `mobile/src/theme/cafeQuotidien.test.ts`:

```ts
  it('overrides the MD3 elevation ramp so stock purple never leaks into headers/menus/dialogs', () => {
    expect((cafeLightTheme.colors as any).elevation).toEqual({
      level0: 'transparent',
      level1: '#EFE7D6',
      level2: '#E8DEC9',
      level3: '#E2D6BE',
      level4: '#DFD2B9',
      level5: '#DCCFB4',
    });
    expect((cafeDarkTheme.colors as any).elevation).toEqual({
      level0: 'transparent',
      level1: '#201812',
      level2: '#241B14',
      level3: '#2A2018',
      level4: '#2C221A',
      level5: '#2E2319',
    });
  });
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd mobile && npx jest src/theme/cafeQuotidien.test.ts`
Expected: FAIL — received values are the stock MD3 elevation hexes (light `level2: '#F2EDF6'`-family, dark `'#232025'`-family), not the café ramp.

- [ ] **Step 4: Implement** — in `mobile/src/theme/cafeQuotidien.ts`, inside `cafeLightTheme.colors` (after `...customLight,`) add:

```ts
    // Elevation ramp: MD3 tints elevated surfaces toward stock purple; these
    // café steps (paper → card → muted) are what headers (adaptNavigationTheme
    // card = level2), Menus, and Dialogs actually render.
    elevation: {
      level0: 'transparent',
      level1: '#EFE7D6',
      level2: '#E8DEC9', // = surface/card — nav headers get this
      level3: '#E2D6BE',
      level4: '#DFD2B9',
      level5: '#DCCFB4', // = surfaceVariant/muted
    },
```

and inside `cafeDarkTheme.colors` (after `...customDark,`):

```ts
    elevation: {
      level0: 'transparent',
      level1: '#201812',
      level2: '#241B14', // = dark card — nav headers get this
      level3: '#2A2018',
      level4: '#2C221A',
      level5: '#2E2319', // = dark surfaceVariant
    },
```

Both must come AFTER the `...custom*` spread so nothing re-overrides them. TypeScript note: `elevation` is a known key of `MD3Colors`, so no cast is needed; if `as const` complains, keep the object literal exactly as above (string values satisfy `MD3ElevationColors`).

- [ ] **Step 5: Run test to verify it passes**

Run: `cd mobile && npx jest src/theme/cafeQuotidien.test.ts`
Expected: PASS (all existing assertions still green).

- [ ] **Step 6: Emulator spot-check** (app running via Metro): open Log In screen (header must be warm brown/beige, not lavender/slate) in both themes via Settings → Theme; open the theme Menu itself — its popup surface must be café-toned.

- [ ] **Step 7: Commit**

```bash
git add mobile/src/theme/cafeQuotidien.ts mobile/src/theme/cafeQuotidien.test.ts
git commit -m "fix(mobile): café elevation ramp — stop MD3 purple leaking into headers, menus, dialogs

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: Safe-area top insets (DuelsHub, Duel, Landing)

**Files:**
- Modify: `mobile/src/screens/main/DuelsHubScreen.tsx` (root ScrollView, ~line 131; styles ~277)
- Modify: `mobile/src/screens/main/DuelScreen.tsx` (topBar style ~line 813; gameplay root ~294)
- Modify: `mobile/src/screens/auth/LandingScreen.tsx` (scrollContent style ~line 336)

**Interfaces:**
- Consumes: `useSafeAreaInsets` from `react-native-safe-area-context` (already installed — CafeTabBar receives insets from the same provider).
- Produces: nothing consumed by other tasks.

All three screens live in `headerShown: false` navigators with fixed padding, so their headers render under the status bar. No test framework covers layout insets — verification is visual (Step 4).

- [ ] **Step 1: DuelsHubScreen** — add the import and hook, then apply the inset:

```tsx
import {useSafeAreaInsets} from 'react-native-safe-area-context';
// inside the component:
const insets = useSafeAreaInsets();
```

Change the ScrollView (keep `styles.content`'s `padding: 22`):

```tsx
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, {paddingTop: insets.top + 12}]}
      refreshControl={undefined}>
```

- [ ] **Step 2: DuelScreen** — same import + hook. The top bar (`styles.topBar`, `paddingTop: 14`) is used by the gameplay render; apply the inset where the style is used:

```tsx
      <View style={[styles.topBar, {paddingTop: insets.top + 8}]}>
```

Check the other render branches in the same file (loading / results states around lines 200–290): any top-level container that starts content at the screen top gets the same `paddingTop: insets.top + 8` treatment.

- [ ] **Step 3: LandingScreen** — same import + hook; the header (with the absolute-positioned Login link) sits inside the ScrollView whose `scrollContent` has `padding: 16`:

```tsx
        contentContainerStyle={[styles.scrollContent, {paddingTop: insets.top + 8}]}
```

The Login link is `position: 'absolute', top: 0` **inside the header View**, which now starts below the inset — no separate change needed.

- [ ] **Step 4: Verify visually on the emulator** — Duels tab (eyebrow + Refresh fully below the clock), start any duel (✕/pips/Q-count clear of the status bar), and the signup step-02 screen (Login link clear of the status icons; reach it by logging out → Start Brewing → enter a code — or temporarily via React DevTools if no code is at hand; a fresh code can be minted with `scripts/mintInviteCodes.ts`).

- [ ] **Step 5: Typecheck + lint + commit**

```bash
cd mobile && npx tsc --noEmit && npm run lint
git add src/screens/main/DuelsHubScreen.tsx src/screens/main/DuelScreen.tsx src/screens/auth/LandingScreen.tsx
git commit -m "fix(mobile): safe-area top insets on DuelsHub, Duel, and Landing screens

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: Avatar proxy PNG variant (server)

**Files:**
- Modify: `server/routes.ts:4140-4176` (the `/api/avatars/:userId/:style/:seed` handler)
- Test: create `tests/integration/avatarProxy.test.ts`

**Interfaces:**
- Produces: `GET /api/avatars/:userId/:style/:seed?format=png` → `image/png` body (default stays `svg`/`image/svg+xml`). Task 4's mobile helper appends `?format=png`.

Background: the server persists `avatarUrl` as this relative proxy path (see `shared/avatarUtils.ts:39`), and the proxy only serves SVG — which RN's `Image` cannot render. PNG passthrough fixes mobile while keeping web (SVG) untouched and avatar identity (style+seed) identical across platforms.

- [ ] **Step 1: Write the failing test** — `tests/integration/avatarProxy.test.ts`. First read the top of `tests/integration/duels.test.ts` and reuse its app/bootstrap helper (import style, `beforeAll` app construction). Then:

```ts
import {describe, it, expect, beforeAll, afterEach, vi} from 'vitest';
import request from 'supertest';
// reuse the same app bootstrap as tests/integration/duels.test.ts

describe('avatar proxy format param', () => {
  afterEach(() => vi.restoreAllMocks());

  it('serves PNG when ?format=png is passed', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), {status: 200}),
    );
    const res = await request(app).get('/api/avatars/u1/bottts/seed1?format=png');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/bottts/png?seed=seed1');
  });

  it('defaults to SVG (unchanged web behavior)', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('<svg/>', {status: 200}));
    const res = await request(app).get('/api/avatars/u1/bottts/seed1');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/svg+xml');
  });

  it('rejects unknown formats', async () => {
    const res = await request(app).get('/api/avatars/u1/bottts/seed1?format=gif');
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/avatarProxy.test.ts`
Expected: FAIL — png request returns `image/svg+xml`, gif request returns 200.

- [ ] **Step 3: Implement** — replace the handler body's URL/response section (`server/routes.ts:4142-4171`) with:

```ts
      const { userId, style, seed } = req.params;

      // Validate style to prevent injection
      const allowedStyles = ['avataaars', 'bottts'];
      if (!allowedStyles.includes(style)) {
        return res.status(400).json({ error: 'Invalid avatar style' });
      }

      // Format: svg (default, web) or png (mobile — RN Image cannot render SVG)
      const format = req.query.format === undefined ? 'svg' : String(req.query.format);
      if (format !== 'svg' && format !== 'png') {
        return res.status(400).json({ error: 'Invalid avatar format' });
      }

      const diceBearUrl = `https://api.dicebear.com/7.x/${style}/${format}?seed=${encodeURIComponent(seed)}${format === 'png' ? '&size=200' : ''}`;
      console.log('[AVATAR PROXY] Fetching avatar from DiceBear');

      const response = await fetch(diceBearUrl);
      if (!response.ok) {
        console.error(`[AVATAR PROXY] DiceBear API error: ${response.status}`);
        return res.status(response.status).json({ error: 'Failed to fetch avatar from DiceBear' });
      }

      res.setHeader('Cache-Control', 'public, max-age=31536000');
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (format === 'png') {
        res.setHeader('Content-Type', 'image/png');
        res.send(Buffer.from(await response.arrayBuffer()));
      } else {
        res.setHeader('Content-Type', 'image/svg+xml');
        res.send(await response.text());
      }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/avatarProxy.test.ts`
Expected: PASS ×3.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/avatarProxy.test.ts
git commit -m "feat(server): avatar proxy ?format=png variant for mobile (RN Image cannot render SVG)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: Mobile `resolveAvatarUrl` helper

**Files:**
- Create: `mobile/src/utils/avatarUrl.ts`
- Test: `mobile/src/utils/avatarUrl.test.ts`

**Interfaces:**
- Consumes: `API_BASE_URL` (exported by `mobile/src/services/apiClient.ts`).
- Produces: `resolveAvatarUrl(avatarUrl?: string | null): string | null` — absolute PNG-capable URL, or `null` when unresolvable. Task 5 consumes it.

- [ ] **Step 1: Write the failing test** — `mobile/src/utils/avatarUrl.test.ts`:

```ts
import {resolveAvatarUrl} from './avatarUrl';
import {API_BASE_URL} from '@services/apiClient';

describe('resolveAvatarUrl', () => {
  it('passes absolute URLs through untouched', () => {
    expect(resolveAvatarUrl('https://api.dicebear.com/7.x/bottts/png?seed=x')).toBe(
      'https://api.dicebear.com/7.x/bottts/png?seed=x',
    );
  });
  it('absolutizes the server avatar-proxy path and requests PNG', () => {
    expect(resolveAvatarUrl('/api/avatars/u1/bottts/seed1')).toBe(
      `${API_BASE_URL}/api/avatars/u1/bottts/seed1?format=png`,
    );
  });
  it('returns null for empty/missing/unknown-relative values', () => {
    expect(resolveAvatarUrl('')).toBeNull();
    expect(resolveAvatarUrl(null)).toBeNull();
    expect(resolveAvatarUrl(undefined)).toBeNull();
    expect(resolveAvatarUrl('/something/else')).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest src/utils/avatarUrl.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `mobile/src/utils/avatarUrl.ts`:

```ts
import {API_BASE_URL} from '@services/apiClient';

/**
 * The server persists avatarUrl as a RELATIVE svg-proxy path
 * (`/api/avatars/<userId>/<style>/<seed>` — see shared/avatarUtils.ts). RN's
 * Image can neither resolve a host-less URI nor decode SVG, so we absolutize
 * against the API host and ask the proxy for its PNG variant (same style+seed
 * → same avatar identity as web).
 */
export function resolveAvatarUrl(avatarUrl?: string | null): string | null {
  if (!avatarUrl) {
    return null;
  }
  if (/^https?:\/\//.test(avatarUrl)) {
    return avatarUrl;
  }
  if (avatarUrl.startsWith('/api/avatars/')) {
    return `${API_BASE_URL}${avatarUrl}?format=png`;
  }
  return null;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd mobile && npx jest src/utils/avatarUrl.test.ts`
Expected: PASS ×3.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/utils/avatarUrl.ts mobile/src/utils/avatarUrl.test.ts
git commit -m "feat(mobile): resolveAvatarUrl — absolutize the server avatar path as PNG

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: AvatarTile with stamp-initial fallback, wired into the three cards

**Files:**
- Modify: `mobile/src/theme/duelTokens.ts` (export the stamp-initial color)
- Create: `mobile/src/components/AvatarTile.tsx`
- Modify: `mobile/src/components/UserCard.tsx:63-69`, `mobile/src/components/ConversationCard.tsx:67-73`, `mobile/src/components/ProfileHeader.tsx:63`
- Test: `mobile/src/components/AvatarTile.test.tsx`

**Interfaces:**
- Consumes: `resolveAvatarUrl` (Task 4), `stampTint(name, isBot, theme)` + `initialOf(name)` (existing, `mobile/src/theme/duelTokens.ts:38-57`).
- Produces: `<AvatarTile name={string} avatarUrl={string|null|undefined} size={number} radius={number} isBot={boolean?} />` — renders the PNG avatar, or a stamp-tinted tile with a white initial when the URL is unresolvable or fails to load.

- [ ] **Step 1: Export the initial color from the theme module** (hex is only allowed in `mobile/src/theme/`) — append to `mobile/src/theme/duelTokens.ts`:

```ts
// White stamp-initial per token sheet §2b — all six tints hold ≥4.5:1 with it.
export const STAMP_INITIAL_COLOR = '#FFF7EE';
```

- [ ] **Step 2: Write the failing test** — `mobile/src/components/AvatarTile.test.tsx` (react-test-renderer + PaperProvider, mirroring `CafeTabBar.test.tsx`'s style):

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {Image} from 'react-native';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import AvatarTile from './AvatarTile';

const render = async (el: React.ReactElement) => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<PaperProvider theme={cafeLightTheme}>{el}</PaperProvider>);
  });
  return tree!;
};

describe('AvatarTile', () => {
  it('renders an Image with the resolved PNG url for a proxy-path avatarUrl', async () => {
    const tree = await render(
      <AvatarTile name="VelvetFox" avatarUrl="/api/avatars/u1/bottts/s1" size={56} radius={16} />,
    );
    const img = tree.root.findByType(Image);
    expect(img.props.source.uri).toMatch(/\/api\/avatars\/u1\/bottts\/s1\?format=png$/);
  });

  it('falls back to the stamp initial when avatarUrl is missing', async () => {
    const tree = await render(<AvatarTile name="VelvetFox" avatarUrl={null} size={56} radius={16} />);
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain('"V"');
  });

  it('falls back to the stamp initial when the image errors', async () => {
    const tree = await render(
      <AvatarTile name="MossyOwl" avatarUrl="/api/avatars/u2/bottts/s2" size={56} radius={16} />,
    );
    await act(async () => {
      tree.root.findByType(Image).props.onError();
    });
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain('"M"');
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `cd mobile && npx jest src/components/AvatarTile.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement** — `mobile/src/components/AvatarTile.tsx`:

```tsx
import React, {useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {initialOf, stampTint, STAMP_INITIAL_COLOR} from '@/theme/duelTokens';
import {resolveAvatarUrl} from '@/utils/avatarUrl';

type Props = {
  name: string;
  avatarUrl?: string | null;
  size: number;
  radius: number;
  isBot?: boolean;
};

/**
 * Card avatar tile: renders the server avatar (via resolveAvatarUrl → PNG) and
 * degrades to a stamp-tinted square with a white initial — a tile is never a
 * blank primary-colored box (the pre-fix failure mode).
 */
export default function AvatarTile({name, avatarUrl, size, radius, isBot}: Props) {
  const theme = useAppTheme();
  const [failed, setFailed] = useState(false);
  const uri = resolveAvatarUrl(avatarUrl);

  if (!uri || failed) {
    return (
      <View
        style={[
          styles.fallback,
          {width: size, height: size, borderRadius: radius, backgroundColor: stampTint(name, isBot, theme)},
        ]}>
        <Text
          style={{
            color: STAMP_INITIAL_COLOR,
            fontFamily: 'BricolageGrotesque_600SemiBold',
            fontSize: Math.round(size * 0.42),
          }}>
          {initialOf(name)}
        </Text>
      </View>
    );
  }

  return (
    <Image
      source={{uri}}
      onError={() => setFailed(true)}
      style={{width: size, height: size, borderRadius: radius}}
    />
  );
}

const styles = StyleSheet.create({
  fallback: {alignItems: 'center', justifyContent: 'center'},
});
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd mobile && npx jest src/components/AvatarTile.test.tsx`
Expected: PASS ×3.

- [ ] **Step 6: Wire into the three cards** — keep each existing `avatarFrame` wrapper `View` (border + overflow) and replace only the `Avatar.Image`:

`UserCard.tsx` (was lines 63-69):
```tsx
        <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
          <AvatarTile name={user.username} avatarUrl={user.avatarUrl} size={56} radius={16} isBot={user.isBot} />
        </View>
```

`ConversationCard.tsx` (was lines 67-73):
```tsx
      <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
        <AvatarTile name={otherUser.username} avatarUrl={otherUser.avatarUrl} size={48} radius={14} isBot={otherUser.isBot} />
      </View>
```

`ProfileHeader.tsx` (was line 63):
```tsx
        <AvatarTile name={user.username} avatarUrl={user.avatarUrl} size={120} radius={24} />
```

Add the `AvatarTile` import to each file; remove the now-unused `Avatar` import where nothing else uses it. If a `user.isBot` property doesn't exist on a card's user type, omit the prop (it's optional).

- [ ] **Step 7: Full mobile checks + emulator verification**

Run: `cd mobile && npx tsc --noEmit && npm test`
Expected: PASS. On the emulator: Discover cards now show bot robot avatars (or stamped initials while offline); Chats rows and Profile identity card likewise — no blank orange squares anywhere.

- [ ] **Step 8: Commit**

```bash
git add mobile/src/components/AvatarTile.tsx mobile/src/components/AvatarTile.test.tsx mobile/src/components/UserCard.tsx mobile/src/components/ConversationCard.tsx mobile/src/components/ProfileHeader.tsx mobile/src/theme/duelTokens.ts mobile/src/utils/avatarUrl.ts
git commit -m "fix(mobile): avatar tiles render PNG via the proxy + stamp-initial fallback (never blank)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 6: Tab indicator inset 20% → 30%

**Files:**
- Modify: `mobile/src/components/CafeTabBar.tsx:110-116` (the `indicator` style)
- Test: `mobile/src/components/CafeTabBar.test.tsx` (update if it asserts indicator geometry)

- [ ] **Step 1: Check the existing test** — `grep -n "20%\|indicator" mobile/src/components/CafeTabBar.test.tsx`. If it asserts `left: '20%'`, update the expectation to `'30%'` FIRST and watch it fail; if it doesn't, add this assertion to the existing suite:

```tsx
  it('renders the active indicator at the sheet inset (30% per side)', async () => {
    const tree = await render(makeProps());
    const flat = JSON.stringify(tree.toJSON());
    expect(flat).toContain('"left":"30%"');
    expect(flat).toContain('"right":"30%"');
  });
```

Run: `cd mobile && npx jest src/components/CafeTabBar.test.tsx` → expected FAIL (still 20%).

- [ ] **Step 2: Implement** — in `CafeTabBar.tsx` `styles.indicator`, change `left: '20%', right: '20%'` to:

```ts
    left: '30%',
    right: '30%',
```

- [ ] **Step 3: Run to verify it passes**

Run: `cd mobile && npx jest src/components/CafeTabBar.test.tsx`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add mobile/src/components/CafeTabBar.tsx mobile/src/components/CafeTabBar.test.tsx
git commit -m "fix(mobile): tab-bar active indicator inset 30% per side per the mock

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 7: Interest chips — remove emoji (plain text per mock)

**Files:**
- Modify: `mobile/src/components/InterestsSelector.tsx` (delete map lines 35-54; chip render line 111)
- Modify: `mobile/src/screens/auth/LandingScreen.tsx` (delete map lines 36-55; chip render line 284)
- Modify: `mobile/src/components/ProfileSection.tsx` (delete map lines 17-31; chip render line 87)

The mock's chips are plain text — no leading glyph. Three *divergent* copies of `getInterestEmoji` exist (ProfileSection's has only 10 interests and a `Books` key that doesn't match the `Literature` interest); all three get deleted, not centralized.

- [ ] **Step 1: Edit all three files** — delete each `getInterestEmoji` function and change each chip label from `{getInterestEmoji(interest)} {interest}` to `{interest}`. Nothing else in the chip JSX changes.

- [ ] **Step 2: Verify no emoji-map remnants**

Run: `grep -rn "getInterestEmoji" mobile/src/`
Expected: no matches.

- [ ] **Step 3: Checks + visual**

Run: `cd mobile && npx tsc --noEmit && npm run lint && npm test`
Expected: PASS. Emulator: signup step-02 chips and Edit Profile chips are text-only.

- [ ] **Step 4: Commit**

```bash
git add mobile/src/components/InterestsSelector.tsx mobile/src/screens/auth/LandingScreen.tsx mobile/src/components/ProfileSection.tsx
git commit -m "fix(mobile): interest chips are plain text per the design system (drop 3 divergent emoji maps)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 8: Remaining emoji → MaterialCommunityIcons

**Files:**
- Modify: `mobile/src/screens/auth/MagicLinkScreen.tsx` (lines 49, 106, 152)
- Modify: `mobile/src/screens/auth/LandingScreen.tsx` (line 115, the ☕ hero)
- Modify: `mobile/src/components/ProfileHeader.tsx` (line 98, ⭐ stat)
- Modify: `mobile/src/components/ProfileSection.tsx` (lines 36-41, 📍 in `formatLocation`)
- Modify: `mobile/src/components/LocationSelector.tsx` (lines 250 📍, 340 💡)
- Modify: `mobile/src/components/AvatarSelector.tsx` (line 64, 💡)
- Modify: `mobile/src/components/UserCard.tsx` (line 102, 📍 distance)
- Modify: `mobile/src/components/ClickableStarRating.tsx` (lines 104, 157, ⭐)

**Interfaces:**
- Consumes: `import Icon from 'react-native-vector-icons/MaterialCommunityIcons';` (the import form the tab navigator already uses — confirm the exact path with `grep -rn "vector-icons" mobile/src/navigation/` and match it).

Out of scope (glyphs the mock itself uses): `✓ ✕ ✗ → ← ↻ ★ ☆ ⚄ 🏆` and bot *message content* emoji.

- [ ] **Step 1: Apply each swap.** Pattern — replace the emoji character with an inline `<Icon>` sized to the line it sits in, colored with the theme role of the surrounding text. The individual swaps:

1. `MagicLinkScreen.tsx:106` — `🔗` hero → `<Icon name="link-variant" size={40} color={theme.colors.cremaText} />` (keep the surrounding hero container).
2. `MagicLinkScreen.tsx:49` — `✉️` success hero → `<Icon name="email-outline" size={40} color={theme.colors.cremaText} />`.
3. `MagicLinkScreen.tsx:152` — strip `💡 ` from the string; add `<Icon name="information-outline" size={16} color={theme.colors.onSurfaceVariant} />` as a leading element of the info-box row (make the box a `flexDirection: 'row'` with `gap: 8, alignItems: 'flex-start'` if it isn't already).
4. `LandingScreen.tsx:115` — `☕` hero → `<Icon name="coffee" size={40} color={theme.colors.cremaText} />` inside the existing tile.
5. `ProfileHeader.tsx:98` — `⭐` → `<Icon name="star" size={14} color={theme.colors.warn} />`.
6. `ProfileSection.tsx` `formatLocation` — remove `📍 ` from all three return strings; render the location row as icon + text: `<Icon name="map-marker-outline" size={14} color={theme.colors.onSurfaceVariant} />` before the `<Text>`.
7. `LocationSelector.tsx:250` — remove `📍 ` from the coords readout; prepend the same `map-marker-outline` icon element. `:340` — strip `💡 ` and lead the info box with `<Icon name="map-marker-outline" size={16} color={theme.colors.onSurfaceVariant} />`.
8. `AvatarSelector.tsx:64` — strip `💡 `; lead with `<Icon name="information-outline" size={16} color={theme.colors.onSurfaceVariant} />`.
9. `UserCard.tsx:102` — `📍 {formatDistance(...)}` → icon + text: `<Icon name="map-marker-outline" size={12} color={theme.colors.onSurfaceVariant} />` beside the distance `<Text>`.
10. `ClickableStarRating.tsx:104,157` — replace the `⭐` text glyphs with `<Icon name={filled ? 'star' : 'star-outline'} size={/* keep the component's existing size prop/value */} color={theme.colors.warn} />`, preserving the existing press targets (≥48dp) and disabled logic. Read the component first; keep its API unchanged.

- [ ] **Step 2: Verify no target emoji remain**

Run: `grep -rn "💡\|🔗\|⭐\|📍\|✉️\|☕" mobile/src/ --include="*.tsx" --include="*.ts" | grep -v ".test."`
Expected: no matches.

- [ ] **Step 3: Checks + visual pass**

Run: `cd mobile && npx tsc --noEmit && npm run lint && npm test`
Expected: PASS. Emulator: Magic Link, signup step-02, Profile, Edit Profile, Location selector all render stroke icons, both themes.

- [ ] **Step 4: Commit**

```bash
git add mobile/src
git commit -m "fix(mobile): replace UI emoji with MaterialCommunityIcons stroke icons per the design system

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 9: PR A docs + verification + PR

**Files:**
- Modify: `CLAUDE.md` (mobile theme bullet), `mobile/README.md`, `docs/01_development/06_api_and_websocket.md` (avatar proxy param)

- [ ] **Step 1: Docs.**
  - CLAUDE.md `theme/cafeQuotidien.ts` bullet: append a sentence — both themes override `colors.elevation` (level0–5) with café values; **any new Paper theme must do the same or headers/menus/dialogs render stock MD3 purple** (`adaptNavigationTheme` reads `elevation.level2`).
  - `mobile/README.md`: add the same elevation gotcha wherever theming is described, plus a line that card avatars use `AvatarTile` (PNG proxy + stamp fallback) — never raw `Avatar.Image` with `user.avatarUrl`.
  - `docs/01_development/06_api_and_websocket.md`: document `GET /api/avatars/:userId/:style/:seed?format=svg|png` (default svg; png added for mobile).

- [ ] **Step 2: Full verification**

```bash
cd mobile && npx tsc --noEmit && npm run lint && npm test && cd .. && npm run check && npm test
```
Expected: all PASS. Then a final emulator sweep of the audit's failing screens (Log In header, theme menu, Duels hub, signup step-02, Discover/Chats/Profile avatars) in light + dark — capture screenshots for the PR description.

- [ ] **Step 3: Push + PR**

```bash
git push -u origin fix/mobile-design-audit-visual
gh pr create --title "fix(mobile): design-audit visual quick wins — café elevation, safe areas, avatars, icons" --body "$(cat <<'EOF'
Phase 1 / PR A of the 2026-07-16 design audit (spec: docs/superpowers/specs/2026-07-16-mobile-design-audit-phase1-design.md).

- Café elevation ramp in both themes — kills the stock-MD3 purple on every nav header, menu, and dialog
- Safe-area top insets on DuelsHub / Duel / Landing
- Avatar tiles: server avatar proxy gains ?format=png; mobile resolves + falls back to stamp initials (no more blank orange squares)
- Tab indicator inset per mock; interest chips plain-text; all UI emoji → MaterialCommunityIcons

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

# PR B — `fix/mobile-design-audit-behavior`

### Task 10: apiClient console hygiene

**Files:**
- Modify: `mobile/src/services/apiClient.ts:284-287` (the blanket `catch`)
- Test: create `mobile/src/services/apiClient.test.ts`

**Interfaces:**
- Consumes: nothing new. Produces: no API change — `request` still re-throws every error; it just stops `console.error`-ing *expected* ones (AbortError, session-expired 401), which is what spams LogBox in dev. `UserContext` already handles the 401 silently (`UserContext.tsx:89-105`).

**Spec deviation (approved rationale):** the spec's B1 called for a user-facing auto-dismissing "Connection lost" toast. Exploration showed there is NO toast system — every observed "toast" was React Native's dev-only LogBox chip mirroring `console.error`; production users never saw any of them. Introducing new toast UI would be scope growth, not a fix, so B1 is implemented as console hygiene only (this task + Task 11). If a user-facing connection banner is wanted later, `WebSocketContext`'s existing `connectionStatus` state is the seam.

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull && git checkout -b fix/mobile-design-audit-behavior
```

- [ ] **Step 2: Write the failing test** — `mobile/src/services/apiClient.test.ts`. Follow the mocking setup used by `mobile/src/contexts/UserContext.test.tsx` (AsyncStorage mock etc. come from the jest setup). Core cases:

```ts
import {apiClient} from './apiClient';

describe('apiClient error logging hygiene', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    (global.fetch as jest.Mock | undefined)?.mockRestore?.();
  });

  it('does not console.error on a 401 (expected: session expiry is handled silently upstream)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false, status: 401, text: async () => JSON.stringify({message: 'unauthorized'}),
      headers: {get: () => 'application/json'},
    }) as any;
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Session expired');
    expect(errorSpy).not.toHaveBeenCalledWith('API request failed:', expect.anything());
  });

  it('does not console.error on AbortError (expected: timeouts/unmounts abort in-flight requests)', async () => {
    const abortErr = Object.assign(new Error('Aborted'), {name: 'AbortError'});
    global.fetch = jest.fn().mockRejectedValue(abortErr) as any;
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Aborted');
    expect(errorSpy).not.toHaveBeenCalledWith('API request failed:', expect.anything());
  });

  it('still console.errors unexpected failures', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed')) as any;
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Network request failed');
    expect(errorSpy).toHaveBeenCalledWith('API request failed:', expect.anything());
  });
});
```

Adapt the mocked response shape to whatever `apiClient.request` actually reads (read `apiClient.ts:203-288` first — e.g. if it uses `response.text()` only, drop the `headers` stub).

- [ ] **Step 3: Run to verify it fails**

Run: `cd mobile && npx jest src/services/apiClient.test.ts`
Expected: the two "does not console.error" cases FAIL (current code logs everything).

- [ ] **Step 4: Implement** — replace the catch at `apiClient.ts:284-287`:

```ts
    } catch (error) {
      const err = error as Error;
      // Expected flows — a 401 is handled silently by UserContext (clears the
      // session and routes to welcome) and AbortError is our own timeout/unmount
      // cancel. console.error here only feeds dev LogBox noise.
      const expected =
        err?.name === 'AbortError' || (err?.message ?? '').includes('Session expired');
      if (!expected) {
        console.error('API request failed:', error);
      }
      throw error;
    }
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd mobile && npx jest src/services/apiClient.test.ts`
Expected: PASS ×3.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/services/apiClient.ts mobile/src/services/apiClient.test.ts
git commit -m "fix(mobile): stop console.error-ing expected API failures (401 session expiry, AbortError)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 11: WebSocket error log downgrade

**Files:**
- Modify: `mobile/src/contexts/WebSocketContext.tsx:247-250`

- [ ] **Step 1: Implement** — transient socket errors are expected (reconnect loop owns recovery); `console.error` turns each one into a LogBox chip:

```ts
        ws.onerror = error => {
          if (isCleaningUp) return;
          // Transient socket errors are expected (reconnect handles recovery);
          // log quietly instead of feeding dev LogBox error chips.
          console.log('WebSocket error (transient):', error);
        };
```

- [ ] **Step 2: Checks + commit**

Run: `cd mobile && npx tsc --noEmit && npm run lint`

```bash
git add mobile/src/contexts/WebSocketContext.tsx
git commit -m "fix(mobile): downgrade transient WebSocket errors from console.error to console.log

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 12: DuelScreen — error state + retry on failed answer submit

**Files:**
- Modify: `mobile/src/screens/main/DuelScreen.tsx` (the `answer` function, lines 168-194, + render)

**Interfaces:**
- Consumes: existing `duelApi.answer` (unchanged), the existing feedback-banner styles (the TIME'S UP callout render — reuse its style objects; `duelTokens` already provides `dangerSoft`).
- Produces: nothing external.

Current failure: `await duelApi.answer(...)` at line 176 is unguarded. On rejection, `selected` is already set (locking every option), no feedback renders, and the `setTimeout` advance never runs — the duel wedges permanently. This is also the source of the "Uncaught (in promise): TypeError: Network request failed" chip (the `void answer(...)` timeout path at line 132 makes the rejection unhandled).

- [ ] **Step 1: Add the error state + guarded await.** New state near the other question states:

```ts
  const [submitError, setSubmitError] = useState<{choice: string} | null>(null);
```

Rework the body of `answer` (keep the guard, timer-clear, and `setSelected` exactly as-is):

```ts
    let res: Awaited<ReturnType<typeof duelApi.answer>>;
    try {
      res = await duelApi.answer(duelId, question.questionId, choice, user?.id);
    } catch {
      // Submission failed (network, server). Unlock the options and surface a
      // retry — never leave the duel wedged on a locked question.
      setSelected(null);
      setSubmitError({choice});
      return;
    }
    setSubmitError(null);
```

…followed by the existing `if (res.accepted...)` logic unchanged.

- [ ] **Step 2: Retry handler + banner.** Handler next to `answer`:

```ts
  function retryAnswer() {
    if (!submitError || !q) {
      return;
    }
    const {choice} = submitError;
    setSubmitError(null);
    void answer(q, choice);
  }
```

Render the banner in the same slot where the feedback callout renders (immediately after the feedback JSX), reusing the feedback callout's container/text styles with the danger tint:

```tsx
        {submitError && (
          <View style={[/* same container style as the TIME'S UP banner */, {backgroundColor: duel.dangerSoft, borderColor: t.colors.error}]}>
            <Text style={[/* same text style */, {color: t.colors.error}]}>
              Couldn't submit your answer — check your connection.
            </Text>
            <TouchableOpacity onPress={retryAnswer} style={{minHeight: 48, justifyContent: 'center'}}>
              <Text style={{color: t.colors.error, fontWeight: '700'}}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}
```

Read the TIME'S UP banner JSX first and substitute its actual style names for the two placeholders above — the banner must look like the existing feedback callouts (this is the only permitted "see existing code" indirection in this plan; the style names are in the same file ~40 lines above the insertion point).

- [ ] **Step 3: Verify the guard still holds.** `answer()` begins with `if (selected !== null || feedback) return;` — after a failure we reset `selected` to null and never set `feedback`, so `retryAnswer` re-enters cleanly. The timeout path (`void answer(question, '__timeout__')`) flows through the same catch. Confirm by reading the final function top-to-bottom.

- [ ] **Step 4: Manual verification on the emulator** (no component-test harness exists for this screen — react-test-renderer with the screen's context/navigation stack is out of scope for this fix):
  1. Start a duel, enable airplane mode on the emulator (`adb shell cmd connectivity airplane-mode enable`), answer a question → the danger banner + Retry appears, options unlock, no LogBox "Uncaught (in promise)" chip.
  2. Disable airplane mode (`… airplane-mode disable`), tap Retry → normal correct/incorrect feedback resumes and the duel advances.

- [ ] **Step 5: Checks + commit**

Run: `cd mobile && npx tsc --noEmit && npm run lint && npm test`

```bash
git add mobile/src/screens/main/DuelScreen.tsx
git commit -m "fix(mobile): duel answer failures surface an error banner with retry instead of wedging the run

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 13: Force-bot duels — `vsBot` param (shared + server)

**Files:**
- Modify: `shared/schema.ts:1036-1040` (`createDuelRequestSchema`)
- Modify: `server/duelRoutes.ts:~50-68` (the `POST /api/duels` opponent resolution)
- Test: extend `tests/integration/duels.test.ts`

**Interfaces:**
- Produces: `POST /api/duels` accepts `vsBot?: boolean` (default `false`). `vsBot: true` skips matchmaking entirely and assigns the DuelBot; combining `vsBot` with `opponentId` is a 400. Task 14 consumes this from mobile.
- Consumes: existing `getDuelBotId()` and `kickBotTurn()` already imported in `duelRoutes.ts`.

Root cause being fixed: "Play DuelBot" sends only `allowBot: true`, and `chooseOpponent` (`server/duelMatchmaking.ts:11-18`) prefers live → async humans, using the bot as last resort — so the button matches humans whenever any are in band.

- [ ] **Step 1: Write the failing test** — in `tests/integration/duels.test.ts`, following the file's existing helpers for creating users/sessions (read its setup first; reuse its user-factory + authenticated-request helpers):

```ts
  it('vsBot: true forces a bot duel even when human candidates exist', async () => {
    // create a second registered human user in the default rating band (reuse the file's user factory)
    const res = await agent.post('/api/duels').set(csrfHeaders).send({vsBot: true});
    expect(res.status).toBe(201);
    expect(res.body.duel.isBotOpponent).toBe(true);
  });

  it('vsBot cannot be combined with opponentId', async () => {
    const res = await agent.post('/api/duels').set(csrfHeaders).send({vsBot: true, opponentId: otherUserId});
    expect(res.status).toBe(400);
  });
```

(Adapt `agent`/`csrfHeaders`/`otherUserId` to the file's actual helper names; assert on whatever success status the existing create-duel tests assert.)

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts`
Expected: the new cases FAIL — `vsBot` is stripped by zod (unknown key) and a human gets matched.

- [ ] **Step 3: Implement schema** — `shared/schema.ts`:

```ts
export const createDuelRequestSchema = z.object({
  category: z.string().max(50).optional(),
  opponentId: z.string().uuid().optional(),
  allowBot: z.boolean().optional().default(true),
  // Force a practice duel against the DuelBot, skipping matchmaking entirely
  // (allowBot merely PERMITS the bot as a last-resort fallback).
  vsBot: z.boolean().optional().default(false),
});
```

- [ ] **Step 4: Implement route** — in `server/duelRoutes.ts`, destructure `vsBot` from the parsed body, reject the invalid combo, and short-circuit matchmaking:

```ts
      if (vsBot && resolvedOpponentId) {
        return res.status(400).json({ message: "vsBot cannot be combined with opponentId" });
      }
      if (vsBot) {
        resolvedOpponentId = await getDuelBotId();
        isBot = true;
      } else if (!resolvedOpponentId) {
        // ...existing findMatch block unchanged...
      }
```

(The existing `if (isBot) kickBotTurn(...)` after `createDuel` already handles the bot's turn.)

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts`
Expected: PASS, including all pre-existing cases.

- [ ] **Step 6: Commit**

```bash
git add shared/schema.ts server/duelRoutes.ts tests/integration/duels.test.ts
git commit -m "feat(server): vsBot param on POST /api/duels — force a DuelBot practice duel, skip matchmaking

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 14: Mobile "Play DuelBot" uses vsBot

**Files:**
- Modify: `mobile/src/services/duelApi.ts:75-78` (`create` body type)
- Modify: `mobile/src/screens/main/DuelsHubScreen.tsx:113-123, 203-208`

**Interfaces:**
- Consumes: Task 13's `vsBot` param.

- [ ] **Step 1: duelApi type** — extend the `create` body:

```ts
  create: (body: {category?: string; opponentId?: string; allowBot?: boolean; vsBot?: boolean}) =>
```

- [ ] **Step 2: DuelsHubScreen** — split the handler. Keep `findDuel` for the "Find a duel" CTA (unchanged, `{allowBot: true}`); add:

```ts
  async function playBot() {
    setLoading(true);
    try {
      const res = await duelApi.create({vsBot: true});
      navigation.navigate('Duel', {duelId: res.duel.id});
    } catch {
      // ignore; user can retry
    } finally {
      setLoading(false);
    }
  }
```

and point the empty-state button at it:

```tsx
          <TouchableOpacity
            style={styles.ghostBtn}
            onPress={playBot}
            disabled={loading}>
            <Text style={styles.ghostBtnText}>Play DuelBot</Text>
          </TouchableOpacity>
```

- [ ] **Step 3: Checks + manual verify**

Run: `cd mobile && npx tsc --noEmit && npm run lint && npm test`
Emulator: tap Play DuelBot → the duel header must show the bot opponent (not `live · <human>`).

- [ ] **Step 4: Commit**

```bash
git add mobile/src/services/duelApi.ts mobile/src/screens/main/DuelsHubScreen.tsx
git commit -m "fix(mobile): Play DuelBot forces a bot practice duel via vsBot instead of falling into human matchmaking

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 15: Back-stack — reproduce, then fix or close; stale comment

**Files:**
- Modify: `mobile/src/screens/auth/OnboardingScreen.tsx:31-32` (stale comment)
- Possibly modify: navigation code IF the exit reproduces

Code analysis says hardware back from Invite/Login/MagicLink **should** pop to the welcome screen (all reached via `navigate`; `Onboarding` is the initial route; no `BackHandler` overrides). The audit twice observed the app exiting to the launcher instead — possibly an emulator/keyevent artifact or an auth-branch remount. Treat as reproduce-first.

- [ ] **Step 1: Reproduce attempt** (fresh app start on the emulator): welcome → "Start Brewing Connections" → Invite screen → press hardware back ONCE (`adb shell input keyevent 4`). Expected per code: back to welcome. Repeat for welcome → Log In → back, and welcome → Log In → Send Magic Link → back → back.

- [ ] **Step 2A (does NOT reproduce):** close the finding as an emulator artifact. Fix only the stale comment at `OnboardingScreen.tsx:31-32` — it claims the screen "self-skips to Landing when the server reports the gate off," but the self-skip lives in `InviteScreen.tsx:46`; rewrite the comment to say the gate state only drives the invite-note copy here.

- [ ] **Step 2B (reproduces):** invoke superpowers:systematic-debugging before changing anything — instrument the nav state (`navigationRef.getRootState()`) at the moment of back-press, find why `Onboarding` is missing beneath, fix the actual cause, and re-verify with Step 1. Do not blind-patch with a `BackHandler`.

- [ ] **Step 3: Commit** (message per outcome, e.g.)

```bash
git add mobile/src/screens/auth/OnboardingScreen.tsx
git commit -m "docs(mobile): correct stale gate-off self-skip comment on OnboardingScreen

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 16: PR B docs + verification + PR

**Files:**
- Modify: `CLAUDE.md` (duels section), `docs/01_development/06_api_and_websocket.md` (vsBot), `mobile/README.md` (error-logging policy)

- [ ] **Step 1: Docs.**
  - `docs/01_development/06_api_and_websocket.md`: document `vsBot` on `POST /api/duels` (forces the DuelBot, 400 with `opponentId`, distinct from `allowBot` fallback semantics).
  - CLAUDE.md duels bullet: add the `vsBot` param + the mobile duel-answer retry behavior in the relevant mobile/server bullets.
  - `mobile/README.md`: add an "error logging policy" note — expected failures (401 session expiry, AbortError, transient WS errors) must not `console.error` (LogBox noise); unexpected failures still do.

- [ ] **Step 2: Full verification**

```bash
cd mobile && npx tsc --noEmit && npm run lint && npm test && cd .. && npm run check && npm test
```
Expected: all PASS. Manual emulator pass: airplane-mode duel retry (Task 12 Step 4), Play DuelBot → bot opponent, back-navigation per Task 15.

- [ ] **Step 3: Rebase if PR A merged, push + PR**

```bash
git fetch origin && git rebase origin/main
git push -u origin fix/mobile-design-audit-behavior
gh pr create --title "fix: design-audit behavior quick wins — duel retry, force-bot duels, error-log hygiene" --body "$(cat <<'EOF'
Phase 1 / PR B of the 2026-07-16 design audit (spec: docs/superpowers/specs/2026-07-16-mobile-design-audit-phase1-design.md).

- Duel answer failures now show a danger banner + Retry instead of permanently wedging the run
- New vsBot param on POST /api/duels; mobile Play DuelBot uses it (was falling into human matchmaking)
- apiClient/WebSocket console hygiene: expected failures (401, AbortError, transient WS) no longer spam dev LogBox
- Back-stack finding: reproduce-first outcome documented; stale OnboardingScreen comment corrected

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

# Ops checklist (manual, no PR — founder go-ahead required per item)

- [ ] Deploy `main` to prod (Contabo) per `docs/03_hosting/06_hetzner_deployment.md` (`docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`) so the 30-day `SESSION_TTL_DAYS` default replaces the old 2-hour expiry. **Ask the founder before running.**
- [ ] Delete the two audit test accounts via the admin panel: `QuickFalcon55`, `SmartDragon73`.
- [ ] Mint replacement invite codes if needed (`DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --count 2 --label "post-audit"`); `6UWS-39RA` and `VFQT-WXDG` are consumed.
