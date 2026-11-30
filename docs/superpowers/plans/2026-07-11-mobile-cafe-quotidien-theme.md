# Mobile Café Quotidien Theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the Claude Design mobile auth/onboarding export — app-wide Café Quotidien PaperProvider theme, bundled fonts, per-screen styling for the five signup screens, and the LocationSelector restyle + stale-selection fix.

**Architecture:** One theme module (`cafeQuotidien.ts`) carries every token; screens read it via a typed `useAppTheme()` and never hardcode hex. Two shared primitives (`Eyebrow`, `WarnCallout`) carry the recurring design idioms. The five screens then get surgical style passes against the vendored delta table. `LocationSelector` keeps its public interface; its internals get the design treatment plus corrected `onChange` semantics.

**Tech Stack:** react-native-paper MD3 theming (`configureFonts`), bare-RN font assets (`react-native.config.js` + asset link), Jest + react-test-renderer (the pattern `__tests__/App.test.tsx` already uses).

**Design contract (BINDING, read before any task):** `docs/design/2026-07-11-mobile-auth-tokens.md` — exact hex values, font families, the per-screen delta table (§2), and judgment calls (§3). The spec is `docs/superpowers/specs/2026-07-11-mobile-cafe-quotidien-theme-design.md`.

## Global Constraints

- Screens/components must read every color via `useAppTheme()` — no hardcoded hex outside `mobile/src/theme/cafeQuotidien.ts`. (Pre-existing hex in files this plan doesn't touch is out of scope.)
- Custom roles beyond MD3: `cremaText`, `warn`, `warnText`, `success` — names exactly as in the token sheet.
- Font family strings exactly: `BricolageGrotesque_600SemiBold`, `Geist_400Regular`, `Geist_500Medium`, `JetBrainsMono_400Regular` (Android resolves families by TTF filename — the files MUST be named `<family>.ttf`).
- Tap targets ≥ 48dp on every control this plan touches.
- Error grammar (judgment call #1): invalid input / network failures = inline error line (error color) under the field; RATE-LIMIT = boxed `WarnCallout`. Frozen copy strings are unchanged — this plan restyles, never rewords.
- `LocationSelector`'s public interface (`value: LocationData | null`, `onChange: (LocationData) => void`, `LocationData` type) is frozen.
- Both themes are first-class: every visual check runs light AND dark.
- From `mobile/`: `npm test -- <pattern>`, `npm run lint`, `npx tsc --noEmit`. Bar: 0 errors in touched files; pre-existing failures (1 AsyncStorage Jest suite, tsc errors in AudioPlayer/MessageBubble/useAudioPlayer, ~37 lint warnings) may not grow. NOTE: `LocationSelector.tsx` has a pre-existing tsc error (readonly cities array) — Task 4 touches that file and MUST clear it (the bar is 0 errors in touched files).
- Commit after every task from the repo root.

---

### Task 1: Theme module + App.tsx swap (TDD)

**Files:**
- Create: `mobile/src/theme/cafeQuotidien.ts`
- Modify: `mobile/App.tsx` (~lines 12, 25-31: swap MD3 themes for Café themes)
- Test: `mobile/src/theme/cafeQuotidien.test.ts`

**Interfaces:**
- Produces: `cafeLightTheme`, `cafeDarkTheme` (Paper MD3 theme objects), `type AppTheme` (theme type incl. custom color roles), `useAppTheme(): AppTheme`. Every later task imports `useAppTheme` from `@/theme/cafeQuotidien` (check the tsconfig alias — `@/*` maps to `src/*` in mobile; if screens elsewhere import via relative paths, match file-local convention).

- [ ] **Step 1: Write the failing test**

Create `mobile/src/theme/cafeQuotidien.test.ts`:

```ts
import {cafeLightTheme, cafeDarkTheme} from './cafeQuotidien';

const CUSTOM_ROLES = ['cremaText', 'warn', 'warnText', 'success'] as const;

describe('cafeQuotidien themes', () => {
  it('exposes every custom role in both themes', () => {
    for (const role of CUSTOM_ROLES) {
      expect((cafeLightTheme.colors as any)[role]).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect((cafeDarkTheme.colors as any)[role]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
  it('matches the token sheet exactly (spot checks)', () => {
    expect(cafeLightTheme.colors.primary).toBe('#C8623B');
    expect(cafeLightTheme.colors.background).toBe('#F2EBDD');
    expect((cafeLightTheme.colors as any).cremaText).toBe('#9A4526');
    expect(cafeDarkTheme.colors.primary).toBe('#E37A4D');
    expect(cafeDarkTheme.colors.background).toBe('#1A140F');
    expect((cafeDarkTheme.colors as any).cremaText).toBe('#E37A4D');
  });
  it('light and dark genuinely differ', () => {
    expect(cafeLightTheme.colors.background).not.toBe(cafeDarkTheme.colors.background);
    expect(cafeLightTheme.colors.onBackground).not.toBe(cafeDarkTheme.colors.onBackground);
  });
  it('sets the Café shape and type', () => {
    expect(cafeLightTheme.roundness).toBe(3);
    expect((cafeLightTheme.fonts as any).headlineMedium.fontFamily).toBe(
      'BricolageGrotesque_600SemiBold',
    );
    expect((cafeLightTheme.fonts as any).labelSmall.fontFamily).toBe('JetBrainsMono_400Regular');
  });
});
```

- [ ] **Step 2: RED** — Run (from `mobile/`): `npm test -- cafeQuotidien` → FAIL (module missing).

- [ ] **Step 3: Implement**

Create `mobile/src/theme/cafeQuotidien.ts` — transcribe the FULL light and dark color maps from `docs/design/2026-07-11-mobile-auth-tokens.md` §1 verbatim (every MD3 role listed there plus the four custom roles; do not invent values for roles the sheet omits — spread the MD3 base for those):

```ts
import {MD3LightTheme, MD3DarkTheme, configureFonts, useTheme} from 'react-native-paper';
import type {MD3Theme} from 'react-native-paper';

/**
 * Café Quotidien — the app-wide theme, generated from the design export
 * (docs/design/2026-07-11-mobile-auth-tokens.md — the BINDING token sheet).
 * Screens read colors ONLY via useAppTheme(); never hardcode hex elsewhere.
 */

const fonts = configureFonts({
  config: {
    displayLarge: {fontFamily: 'BricolageGrotesque_600SemiBold'},
    headlineMedium: {fontFamily: 'BricolageGrotesque_600SemiBold'},
    titleMedium: {fontFamily: 'Geist_500Medium'},
    bodyMedium: {fontFamily: 'Geist_400Regular'},
    labelSmall: {fontFamily: 'JetBrainsMono_400Regular', letterSpacing: 1.4},
  },
});

const customLight = {
  cremaText: '#9A4526',
  warn: '#C68A2E',
  warnText: '#8A5A18',
  success: '#5D7A38',
};

const customDark = {
  cremaText: '#E37A4D',
  warn: '#E0A94B',
  warnText: '#E0A94B',
  success: '#86A95B',
};

export const cafeLightTheme = {
  ...MD3LightTheme,
  roundness: 3,
  fonts,
  colors: {
    ...MD3LightTheme.colors,
    primary: '#C8623B',
    onPrimary: '#FFF7EE',
    primaryContainer: '#F1D6C5',
    onPrimaryContainer: '#9A4526',
    secondary: '#221912',
    onSecondary: '#FFF7EE',
    background: '#F2EBDD',
    onBackground: '#221912',
    surface: '#E8DEC9',
    onSurface: '#221912',
    surfaceVariant: '#DCCFB4',
    onSurfaceVariant: '#5A4A3C',
    outline: '#D1C2A4',
    error: '#B43E2E',
    onError: '#FFF7EE',
    ...customLight,
  },
} as const;

export const cafeDarkTheme = {
  ...MD3DarkTheme,
  roundness: 3,
  fonts,
  colors: {
    ...MD3DarkTheme.colors,
    primary: '#E37A4D',
    onPrimary: '#1A140F',
    primaryContainer: '#3B2418',
    onPrimaryContainer: '#E8A07B',
    secondary: '#EFE4D0',
    onSecondary: '#1A140F',
    background: '#1A140F',
    onBackground: '#EFE4D0',
    surface: '#241B14',
    onSurface: '#EFE4D0',
    surfaceVariant: '#2E2319',
    onSurfaceVariant: '#BFAE94',
    outline: '#3A2D20',
    error: '#D86250',
    onError: '#1A140F',
    ...customDark,
  },
} as const;

/** Paper theme + the Café custom color roles, without per-call casts. */
export type AppTheme = MD3Theme & {colors: MD3Theme['colors'] & typeof customLight};

export const useAppTheme = () => useTheme<AppTheme>();
```

`mobile/App.tsx`: replace the `MD3LightTheme, MD3DarkTheme` import usage — import `{cafeLightTheme, cafeDarkTheme}` from `./src/theme/cafeQuotidien` and use them in the existing `isDarkMode ? … : …` switch (read the file; keep the `PaperProvider`/StatusBar wiring otherwise identical).

- [ ] **Step 4: GREEN** — `npm test -- cafeQuotidien` → PASS (4 tests). `npm test -- App` → the pre-existing App suite state unchanged.

- [ ] **Step 5: Lint + tsc + commit**

Run (from `mobile/`): `npm run lint && npx tsc --noEmit` → 0 errors in touched files.

```bash
git add mobile/src/theme/cafeQuotidien.ts mobile/src/theme/cafeQuotidien.test.ts mobile/App.tsx
git commit -m "feat(mobile): Café Quotidien app-wide theme (light+dark, typed custom roles)"
```

---

### Task 2: Bundle the three fonts

**Files:**
- Create: `mobile/assets/fonts/BricolageGrotesque_600SemiBold.ttf`, `Geist_400Regular.ttf`, `Geist_500Medium.ttf`, `JetBrainsMono_400Regular.ttf`, `mobile/assets/fonts/OFL-LICENSES.md`
- Create: `mobile/react-native.config.js`
- Generated: font copies under `mobile/android/app/src/main/assets/fonts/` (via the link step)

**Interfaces:**
- Consumes: the family strings Task 1 baked into the theme. The TTF FILENAMES must equal those strings (Android family = filename without extension).

- [ ] **Step 1: Fetch the fonts (all OFL 1.1)**

From `mobile/`:

```bash
mkdir -p assets/fonts && cd assets/fonts
# Bricolage Grotesque (Google Fonts repo — static SemiBold)
curl -fsSL -o BricolageGrotesque_600SemiBold.ttf "https://github.com/google/fonts/raw/main/ofl/bricolagegrotesque/BricolageGrotesque%5Bopsz,wdth,wght%5D.ttf"
# Geist (vercel/geist-font release statics)
curl -fsSL -o Geist_400Regular.ttf "https://github.com/vercel/geist-font/raw/main/fonts/geist-sans/Geist-Regular.ttf" || true
curl -fsSL -o Geist_500Medium.ttf  "https://github.com/vercel/geist-font/raw/main/fonts/geist-sans/Geist-Medium.ttf" || true
# JetBrains Mono
curl -fsSL -o JetBrainsMono_400Regular.ttf "https://github.com/JetBrains/JetBrainsMono/raw/master/fonts/ttf/JetBrainsMono-Regular.ttf"
```

REPO PATHS DRIFT: if any URL 404s, locate the current canonical TTF (Google Fonts repo for Bricolage — if only the variable font exists, instantiate the static 600 with `fonttools varLib.instancer` is NOT available; instead download the variable TTF and rename it — Android picks the default instance, then set `fontWeight: '600'` is unreliable, so PREFER a true static: google/fonts `static/` dirs or the family's own GitHub releases). Verify each file is a real TTF: `file *.ttf` → "TrueType font data". Record exact sources + licenses in `OFL-LICENSES.md` (family, version, source URL, SIL OFL 1.1 notice).

- [ ] **Step 2: Link**

Create `mobile/react-native.config.js`:

```js
module.exports = {
  project: {ios: {}, android: {}},
  assets: ['./assets/fonts'],
};
```

Run (from `mobile/`): `npx react-native-asset`
Expected: fonts copied to `android/app/src/main/assets/fonts/` (and iOS plist updates). If `react-native-asset` is unavailable/fails, copy manually: `mkdir -p android/app/src/main/assets/fonts && cp assets/fonts/*.ttf android/app/src/main/assets/fonts/` — that is sufficient for Android (the beta target).

- [ ] **Step 3: Render check (emulator)**

`npm run android` (dev server not required — any screen works). Verify the Onboarding headline renders in Bricolage (distinctly different from Roboto) and no `fontFamily "…" is not a system font` warnings appear in Metro. If a family warns: the filename↔family string mismatch is the cause — fix the filename, re-link, rebuild.

- [ ] **Step 4: Commit**

```bash
git add mobile/assets/fonts mobile/react-native.config.js mobile/android/app/src/main/assets/fonts
git commit -m "feat(mobile): bundle Bricolage Grotesque / Geist / JetBrains Mono (OFL) font assets"
```

---

### Task 3: Shared primitives — `Eyebrow` + `WarnCallout` (TDD)

**Files:**
- Create: `mobile/src/components/ui/Eyebrow.tsx`, `mobile/src/components/ui/WarnCallout.tsx`
- Test: `mobile/src/components/ui/primitives.test.tsx`

**Interfaces:**
- Consumes: `useAppTheme` (Task 1).
- Produces: `Eyebrow({children, style?})` — mono uppercase micro-label in `cremaText`; `WarnCallout({children, icon?, testID?})` — tinted warn box (warn-toned border + translucent warn bg, `warnText` copy). Task 4 and 5 import from `@components/ui/Eyebrow` / `@components/ui/WarnCallout` (or the file-local relative convention — match `mobile/src/components/` siblings).

- [ ] **Step 1: Write the failing tests**

Create `mobile/src/components/ui/primitives.test.tsx` (pattern from `mobile/__tests__/App.test.tsx` — react-test-renderer):

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {Eyebrow} from './Eyebrow';
import {WarnCallout} from './WarnCallout';

const wrap = (el: React.ReactElement) =>
  renderer.create(<PaperProvider theme={cafeLightTheme}>{el}</PaperProvider>);

describe('Eyebrow', () => {
  it('uppercases its text and uses the cremaText role', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = wrap(<Eyebrow>invite only</Eyebrow>);
    });
    const texts = tree.root.findAll(n => n.props.testID === 'eyebrow-text');
    expect(texts.length).toBe(1);
    expect(texts[0].props.children).toBe('INVITE ONLY');
    const flat = [texts[0].props.style].flat(Infinity).filter(Boolean);
    expect(flat.some((s: any) => s.color === '#9A4526')).toBe(true);
  });
});

describe('WarnCallout', () => {
  it('renders children inside a warn-toned box', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = wrap(<WarnCallout testID="cb">Too many requests</WarnCallout>);
    });
    const box = tree.root.findAll(n => n.props.testID === 'cb');
    expect(box.length).toBe(1);
    const flat = [box[0].props.style].flat(Infinity).filter(Boolean);
    expect(flat.some((s: any) => s.borderColor === '#C68A2E')).toBe(true);
  });
});
```

- [ ] **Step 2: RED** — `npm test -- primitives` → FAIL (modules missing).

- [ ] **Step 3: Implement**

`mobile/src/components/ui/Eyebrow.tsx`:

```tsx
import React from 'react';
import {StyleSheet, type StyleProp, type TextStyle} from 'react-native';
import {Text} from 'react-native-paper';
import {useAppTheme} from '../../theme/cafeQuotidien';

/** Mono uppercase micro-label ("INVITE ONLY", "STEP 02 / 04") — the Café eyebrow idiom. */
export function Eyebrow({children, style}: {children: string; style?: StyleProp<TextStyle>}) {
  const theme = useAppTheme();
  return (
    <Text
      variant="labelSmall"
      testID="eyebrow-text"
      style={[styles.eyebrow, {color: theme.colors.cremaText}, style]}>
      {children.toUpperCase()}
    </Text>
  );
}

const styles = StyleSheet.create({
  eyebrow: {letterSpacing: 1.4},
});
```

`mobile/src/components/ui/WarnCallout.tsx`:

```tsx
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Text, Icon} from 'react-native-paper';
import {useAppTheme} from '../../theme/cafeQuotidien';

/**
 * Boxed warn-toned callout — the heavier "come back later" treatment
 * (rate-limits, permission-denied hints). NOT for field-validation errors,
 * which stay inline in the error color (design judgment call #1).
 */
export function WarnCallout({
  children,
  icon = 'refresh',
  testID,
}: {
  children: React.ReactNode;
  icon?: string;
  testID?: string;
}) {
  const theme = useAppTheme();
  return (
    <View
      testID={testID}
      style={[
        styles.box,
        {borderColor: theme.colors.warn, backgroundColor: `${theme.colors.warn}1A`},
      ]}>
      <Icon source={icon} size={18} color={theme.colors.warnText} />
      <Text variant="bodySmall" style={[styles.text, {color: theme.colors.warnText}]}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 48,
  },
  text: {flexShrink: 1},
});
```

(If Paper's `Icon` export differs in the installed version, use `List.Icon` or `IconButton` equivalently — check `node_modules/react-native-paper` exports; keep 18px sizing.)

- [ ] **Step 4: GREEN** — `npm test -- primitives` → PASS. Lint + tsc clean in touched files.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/components/ui mobile/src/components/ui/primitives.test.tsx
git commit -m "feat(mobile): Eyebrow + WarnCallout design primitives"
```

---

### Task 4: LocationSelector — design restyle + stale-selection fix (TDD)

**Files:**
- Modify: `mobile/src/components/LocationSelector.tsx`
- Test: `mobile/src/components/LocationSelector.test.tsx` (new)

**Interfaces:**
- Consumes: `useAppTheme`, `WarnCallout` (Task 3). Public interface FROZEN (`LocationData`, props).
- Produces: corrected `onChange` semantics all three consumers rely on: switching mode reports `{type:'none'}` until the new mode has a complete value; `'gps'` reports coords only after a successful fix; `'city'` reports only when a city is picked. Post-denial: an inline `WarnCallout` (testID `location-denied-hint`) appears under the GPS option after a permission denial, steering to city/anywhere (the native alert still fires — unchanged).

- [ ] **Step 1: Write the failing behavior tests**

Create `mobile/src/components/LocationSelector.test.tsx`:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, RadioButton} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import LocationSelector, {type LocationData} from './LocationSelector';

jest.mock('react-native-geolocation-service', () => ({getCurrentPosition: jest.fn()}));
jest.mock('react-native-permissions', () => ({
  request: jest.fn(),
  PERMISSIONS: {ANDROID: {ACCESS_FINE_LOCATION: 'fine'}},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied'},
}));

const setup = (value: LocationData | null = null) => {
  const onChange = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <LocationSelector value={value} onChange={onChange} />
      </PaperProvider>,
    );
  });
  const setType = (t: string) =>
    act(() => {
      tree.root.findByType(RadioButton.Group).props.onValueChange(t);
    });
  return {tree, onChange, setType};
};

describe('LocationSelector mode-switch semantics', () => {
  it('switching away from a picked city reports none (no stale city)', () => {
    const {onChange, setType} = setup({
      type: 'city', city: 'Dhaka', country: 'Bangladesh', latitude: 23.8, longitude: 90.4,
    });
    setType('gps');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });
  it('switching to city with no city picked reports none (no stale GPS)', () => {
    const {onChange, setType} = setup({type: 'gps', latitude: 1, longitude: 2});
    setType('city');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });
  it('anywhere reports {type: none}', () => {
    const {onChange, setType} = setup(null);
    setType('none');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });
  it('shows the denied hint after a permission denial', async () => {
    const {request} = require('react-native-permissions');
    request.mockResolvedValue('denied');
    const {tree, setType} = setup(null);
    setType('gps');
    const gpsButton = tree.root.findAll(
      n => n.props.testID === 'button-get-gps',
    )[0];
    await act(async () => {
      await gpsButton.props.onPress();
    });
    expect(tree.root.findAll(n => n.props.testID === 'location-denied-hint').length).toBe(1);
  });
});
```

- [ ] **Step 2: RED** — `npm test -- LocationSelector` → FAIL (semantics + missing testIDs/hint).

- [ ] **Step 3: Implement**

In `mobile/src/components/LocationSelector.tsx` (read the whole file first; it already uses `List.Accordion`):

a) **Semantics** — replace `handleLocationTypeChange`:

```ts
  // Mode switching must never leave the parent holding the PREVIOUS mode's
  // data (stale-selection bug): report {type:'none'} until the newly selected
  // mode has a complete value (GPS fix landed / city picked).
  const handleLocationTypeChange = (type: 'gps' | 'city' | 'none') => {
    setLocationType(type);
    if (type === 'city' && selectedCity && selectedCountry) {
      const coords = CITY_COORDINATES[selectedCity];
      onChange({
        type: 'city',
        city: selectedCity,
        country: selectedCountry,
        latitude: coords?.latitude,
        longitude: coords?.longitude,
      });
    } else {
      onChange({type: 'none'});
    }
  };
```

(GPS success already calls `onChange({type:'gps', latitude, longitude})` — keep; that is the "complete" moment.)

b) **Denied hint** — add state `const [permissionDenied, setPermissionDenied] = useState(false);`; set `true` in BOTH the `result !== RESULTS.GRANTED` branch and the `getCurrentPosition` error callback (clear to `false` on a successful fix). Render under the GPS option:

```tsx
          {locationType === 'gps' && permissionDenied && (
            <WarnCallout icon="map-marker-off" testID="location-denied-hint">
              Location permission was denied. You can pick a city below or
              continue with "anywhere" — change this anytime in your profile.
            </WarnCallout>
          )}
```

c) **Design restyle** (delta table + judgment call #3): add `testID="button-get-gps"` to the GPS button; `RadioButton.Item`/rows `minHeight: 48`; accordion headers `minHeight: 48` with `titleStyle={{fontFamily: 'BricolageGrotesque_600SemiBold'}}`; selected city row keeps `primaryContainer` bg and gets its check icon in `cremaText` (`right={() => <List.Icon color={theme.colors.cremaText} icon="check" />}` on the selected row); replace `useTheme` with `useAppTheme`. Replace the emoji `📍` selected-location line with a `bodyMedium` line in `cremaText`.

d) **Clear the file's pre-existing tsc error** (readonly `string[]` from the `LOCATIONS` const): type `getCitiesForCountry` as `readonly string[]` and adjust usages.

- [ ] **Step 4: GREEN** — `npm test -- LocationSelector` → PASS (4 tests). `npx tsc --noEmit` → LocationSelector no longer in the error list; lint clean.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/components/LocationSelector.tsx mobile/src/components/LocationSelector.test.tsx
git commit -m "feat(mobile): LocationSelector Café restyle + stale-selection fix + denied hint"
```

---

### Task 5: Five-screen styling pass + dual-theme emulator verification

**Files:**
- Modify: `mobile/src/screens/auth/OnboardingScreen.tsx`, `InviteScreen.tsx`, `LandingScreen.tsx`, `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx`, `LocationScreen.tsx`
- Modify: `mobile/README.md` (visual-verification note in the on-device checklist)

**Interfaces:**
- Consumes: `useAppTheme`, `Eyebrow`, `WarnCallout`, the delta table (`docs/design/2026-07-11-mobile-auth-tokens.md` §2) — read it in full before editing.

Per-screen checklist (frozen copy NEVER changes; styles only, except the two designed swaps below):

1. **All five**: replace `useTheme` with `useAppTheme`; remove any hardcoded hex introduced by earlier passes (grep each file for `#` in styles); contained CTAs get `borderRadius: 14, minHeight: 48` + `contentStyle={{height: 48}}`; cards/`Surface` sheets `borderRadius: 18`.
2. **Step eyebrows**: add `<Eyebrow>` headers — Invite: `invite only`; Landing: `step 02 / 04`; Terms: `step 03 / 04`; Location: `step 04 / 04`. (Numbering: Invite is step 01. The founder verifies against canvas §22 in the side-by-side; adjust there if the canvas numbers differ.)
3. **InviteScreen**: code input → `mode="flat"` transparent bg, `underlineColor: outline`, `activeUnderlineColor: primary`, keep mono font for the code; code + request-form field labels become `Eyebrow` texts above the fields. ERROR SWAP (judgment call #1): the invalid-code and 400/network request errors render as inline error lines (small `error`-colored `Text` with a leading ✕, directly under the field — replacing the current `Surface` errorContainer boxes); the RATE-LIMIT error alone becomes `<WarnCallout>` with the frozen copy. Request-confirmation text stays, styled `bodyMedium` on `onSurfaceVariant`.
4. **LandingScreen**: interest chips → `mode="outlined"`, selected = `primary` bg + `onPrimary` text, `minHeight: 48`; age `SegmentedButtons` selected segment `primary` fill; username/looking-for inputs flat with Eyebrow labels; 18+ `Checkbox.Item` wrapper `minHeight: 48`.
5. **TermsOfServiceScreen**: document frame `Surface` `borderRadius: 18` with fixed max-height + an absolute bottom-fade `Surface` (translucent `background`-colored, ~24dp) per the delta table; fallback notice becomes italic `warnText` (visible line above the summary — copy unchanged); footer links use `cremaText`.
6. **LocationScreen**: heading `headlineMedium` (Bricolage via theme); subtitle `onSurfaceVariant`; CTA per the global button spec.
7. Checkbox styling (Invite + Landing): checked = square feel — Paper MD3 checkboxes are library-drawn; apply `theme.colors.primary` via the theme (automatic) and do NOT fight the ripple shape beyond what props allow. (The radius-6 square is a known Paper limitation — note it in the README visual-verification section as an accepted deviation unless the founder objects in the side-by-side.)

- [ ] **Step 1: Apply the checklist file by file** (five small commits or one — implementer's choice, but lint/tsc between files).

- [ ] **Step 2: Static checks** — `npm run lint && npx tsc --noEmit` → 0 errors in touched files; `npm test` → suites unchanged (screens have no unit tests; primitives/theme/LocationSelector suites still green).

- [ ] **Step 3: Emulator dual-theme walkthrough**

Flip `USE_PRODUCTION_SERVER=false` (`mobile/src/config/devServer.ts`), start `INVITE_GATE_ENABLED=true npm run dev` (repo root), mint a test code, `npm run android`. For EACH theme (toggle via the app's theme setting or the OS setting, per `ThemeContext`'s source — read it):
- All five screens render with Café colors + Bricolage headings + mono eyebrows; no stock-purple MD3 remnants anywhere in the flow.
- Every state: invite gate loader / code error (inline, error color) / request form / rate-limit (WarnCallout — trigger via 4 rapid submits) / confirmation; Terms loading / live / fallback (kill server); Location default / GPS / city accordion / denied hint (deny the permission).
- Functional regression: complete one full signup (code → … → create) to prove the restyle broke nothing.
Screenshot each screen (both themes) via `adb exec-out screencap -p > shot-N.png` into the scratchpad and list the paths in your report — the founder's side-by-side needs them.
REVERT `USE_PRODUCTION_SERVER`, kill servers.

- [ ] **Step 4: Commit**

```bash
git add mobile/src/screens mobile/README.md
git commit -m "feat(mobile): Café Quotidien styling pass across the five signup screens"
```

---

### Task 6: Docs + roadmap close-out

**Files:**
- Modify: `docs/00_overview/04_roadmap.md` (design-drift parity item → RESOLVED, matching the done-style of its neighbors, pointing at the theme module + this spec)
- Modify: `docs/01_development/05_mobile_app.md` (theme module, fonts, `useAppTheme` convention, no-hardcoded-hex rule)
- Modify: `docs/01_development/02_repo_structure.md` (`mobile/src/theme/`, `mobile/src/components/ui/`, `mobile/assets/fonts/`)
- Modify: `docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md` (status header: implemented — see `docs/design/2026-07-11-mobile-auth-tokens.md` + spec)
- Modify: `CLAUDE.md` (Mobile section: theme/fonts lines + the useAppTheme/no-hex rule)

- [ ] **Step 1: Make the edits** (surgical; every claim matches shipped code).
- [ ] **Step 2: Full verification** — from `mobile/`: `npm test && npm run lint && npx tsc --noEmit` (bar: nothing new; LocationSelector's old tsc error must be GONE). From repo root: `npm test` → server suite green.
- [ ] **Step 3: Commit**

```bash
git add docs/ CLAUDE.md
git commit -m "docs(mobile): Café Quotidien theme implemented — roadmap close-out + conventions"
```
