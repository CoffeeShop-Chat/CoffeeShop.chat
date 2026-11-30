# Mobile Café Quotidien Theme (Design Export Implementation) — Design Spec

**Date:** 2026-07-11
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Design source of truth:** the Claude Design export `handoff/mobile-auth-tokens.md` (canvas §22,
project `CoffeeShop` / 1eebe362-137f-43fd-ad9f-01f123ac0507), vendored into this repo as
`docs/design/2026-07-11-mobile-auth-tokens.md` — the tokens, per-screen deltas, and judgment
calls in that file are BINDING; this spec only records scope and engineering decisions around it.
**Prerequisite:** PR #87 merged (the five screens incl. `LocationScreen` live there); branch
from `main` after.

---

## 1. Goal & Context

The mobile auth/onboarding screens shipped with react-native-paper defaults (the audit's
design-drift finding). The founder ran the engineering-scoped design prompt in Claude Design;
the export delivers a full Café Quotidien mapping: PaperProvider color themes (light + dark),
a font config, per-screen StyleSheet deltas, and five recorded judgment calls. This sub-project
implements that export.

### Founder decisions (recorded)
- **App-wide theme** — the Café Quotidien PaperProvider theme replaces stock MD3 for the whole
  app (auth screens get the full treatment; other screens inherit colors/roundness and get
  their own polish later).
- **Bundle all three fonts** — Bricolage Grotesque (SemiBold), Geist (Regular, Medium),
  JetBrains Mono (Regular); all OFL-licensed, shipped as app assets (no native deps).
- **Build the flagged NEW element** — the post-GPS-denial inline warn hint on the location
  selector (designer's judgment call #2).
- **Fold in the LocationSelector bug fix** — the logged stale-selection-on-mode-switch bug is
  fixed as part of the component's design rebuild, with unit tests.

### Success criteria
- Both themes expose every token from the sheet (incl. custom roles `cremaText`, `warn`,
  `warnText`, `success`) and drive the whole app via the existing `ThemeContext` switch.
- The five auth/onboarding screens match the export's per-screen delta table in both themes:
  48dp CTAs (radius 14), cards radius 18, stamp chips radius 6, flat inputs with mono-eyebrow
  labels, square primary checkboxes, filled-primary selected chips, accordion city picker.
- Error grammar per judgment call #1: invalid-code = inline error line under the field;
  rate-limit = boxed warn callout; Terms fallback notice = italic warn line.
- `LocationSelector`: `List.Accordion` city drill-down; post-denial warn hint; switching mode
  without completing a selection can no longer submit the previous mode's data (bug fix,
  unit-tested).
- Founder signs off on an emulator side-by-side against canvas §22 renders (both themes).

### Out of scope (YAGNI)
- Redesigning non-auth screens (they inherit theme colors only; per-screen passes are future
  work — the existing local themes like `duelsTheme.ts`/`badgeTheme.ts` are NOT touched).
- Web changes; icon/asset changes beyond fonts; the `cs-mark` seal beyond what the invite
  screen header needs (reuse the existing text glyph approach from the export).
- Animation/motion work (`handoff/motion.md` is web-scoped).

---

## 2. Architecture

1. **`mobile/src/theme/cafeQuotidien.ts`** — exports `cafeLightTheme`, `cafeDarkTheme`
   (spread `MD3LightTheme`/`MD3DarkTheme`, override `colors` with the sheet's hex values,
   `roundness: 3`, `fonts: configureFonts(...)` per the sheet), plus
   `type AppTheme` and `useAppTheme(): AppTheme` (typed `useTheme` wrapper exposing the custom
   roles without casts). Unit-tested (role presence, light≠dark, exact hex spot-checks).
2. **Fonts** — `mobile/assets/fonts/*.ttf` + `mobile/react-native.config.js`
   (`assets: ['./assets/fonts']`) + `npx react-native-asset`; Android family names = file
   basenames, which must match the `configureFonts` families from the sheet
   (`BricolageGrotesque_600SemiBold`, `Geist_400Regular`, `Geist_500Medium`,
   `JetBrainsMono_400Regular`).
3. **`mobile/App.tsx`** — swap `MD3LightTheme/MD3DarkTheme` for the Café themes in the
   existing `useThemeContext()` switch. StatusBar colors keep reading `theme.colors.background`.
4. **Screen passes** (five screens from PR #87's flow) — apply the delta table + error grammar.
   Shared primitives that recur (mono eyebrow label, boxed warn callout) become small
   components in `mobile/src/components/ui/` (e.g. `Eyebrow.tsx`, `WarnCallout.tsx`) rather
   than copy-pasted styles.
5. **`LocationSelector` rebuild** — same public interface (`value: LocationData | null`,
   `onChange`); internals: `List.Accordion` country→city drill-down, post-denial inline warn
   hint (NEW element), and the mode-switch fix: changing the location type clears/derives the
   reported `LocationData` so the parent never holds a stale value from the previous mode
   (`onChange` fires on every mode switch — 'gps' before a fix resolves reports `null`-like
   pending state via `{type:'gps'}` only after coordinates arrive; switching to 'city' with no
   city picked reports nothing until a city is chosen, and the parent's existing
   `type !== 'none'` + undefined-spread semantics keep the payload honest). Consumers
   (`LocationScreen`, `EditProfileScreen`, `ProfileSetupScreen`) unchanged.
6. **Docs** — roadmap design-drift item resolved; `CLAUDE.md` + `05_mobile_app.md` theme/font
   notes; design prompt doc gets an "implemented" pointer.

## 3. Error handling / edge cases

- Fonts failing to load (bad link) surface as RN redbox in dev — the plan's emulator step
  verifies all four families render before the screen passes start.
- `useAppTheme()` is the only sanctioned accessor for custom roles; screens must not hardcode
  hex (the delta table's values all come from the theme).
- Dark mode parity is a first-class acceptance criterion — every screen state is checked in
  both themes, not just light.

## 4. Testing

- Jest: theme module (both themes expose all roles incl. custom; light≠dark; spot-check
  `primary`/`background`/`cremaText` hex against the sheet); `LocationSelector` behavior tests
  (mode-switch clears stale selection; city pick reports coords; 'none' reports `{type:'none'}`).
- Static: mobile lint + tsc to the established bar (0 errors in touched files).
- Emulator: all five screens × states × BOTH themes; font-family render check; the invite
  request form, Terms live/fallback, and Location flows re-walked (functional regression guard
  — the flows were verified in sub-projects 2–3 and must not break).
- Founder: side-by-side vs canvas §22 (`ref/48`–`ref/52`) — final visual sign-off.

## 5. Documentation touchpoints

- `docs/00_overview/04_roadmap.md` — design-drift item → resolved (implemented).
- `docs/01_development/05_mobile_app.md` — theme module, fonts, useAppTheme convention.
- `CLAUDE.md` — mobile section: theme/fonts lines; note the "no hardcoded hex in screens" rule.
- `docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md` — status note.
