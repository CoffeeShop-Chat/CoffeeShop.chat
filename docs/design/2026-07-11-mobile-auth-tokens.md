# Mobile Auth & Onboarding — token sheet + notes (React Native / react-native-paper)

> Vendored verbatim from the Claude Design project `CoffeeShop`
> (1eebe362-137f-43fd-ad9f-01f123ac0507), file `handoff/mobile-auth-tokens.md`, canvas §22,
> imported 2026-07-11. This file is the BINDING design contract for the mobile theme
> implementation (spec: `docs/superpowers/specs/2026-07-11-mobile-cafe-quotidien-theme-design.md`).

Final visuals for the 5-screen native auth flow (canvas §22). Maps Café Quotidien onto a `PaperProvider` theme + per-screen `StyleSheet` deltas. **No new native deps.** All frozen copy quoted verbatim in the designs. Android-first: every tappable control ≥ 48dp.

## 1. PaperProvider theme overrides

Drop into `theme={{ ... }}`. HSL shown for traceability to the web tokens; RN wants hex — both given. Roles mirror the web system (`background`/paper, `foreground`/ink, `primary`/crema, `muted-foreground`, `error`, `accent`).

```ts
// LIGHT — MD3 role : Café Quotidien token
const lightColors = {
  primary:            '#C8623B', // --primary / crema (fills, contained buttons)
  onPrimary:          '#FFF7EE', // --primary-foreground (warm off-white)
  primaryContainer:   '#F1D6C5', // --crema-soft
  onPrimaryContainer: '#9A4526', // --crema-text (AA small-text terracotta, 16 60% 38%)
  secondary:          '#221912', // --ink (dark solid buttons)
  onSecondary:        '#FFF7EE',
  background:         '#F2EBDD', // --background / paper
  onBackground:       '#221912', // --foreground / ink
  surface:            '#E8DEC9', // --card
  onSurface:          '#221912',
  surfaceVariant:     '#DCCFB4', // --muted
  onSurfaceVariant:   '#5A4A3C', // --muted-foreground (7.0:1 on paper)
  outline:            '#D1C2A4', // --rule / border + input
  error:              '#B43E2E', // --danger
  onError:            '#FFF7EE',
  // custom (add via theme, read with useTheme()):
  cremaText:          '#9A4526', // small terracotta text — eyebrows, links, +N
  warn:               '#C68A2E', // --warn (icons/fills/large only)
  warnText:           '#8A5A18', // --warn-text (small warn text, 34 65% 34%)
  success:            '#5D7A38',
};

// DARK
const darkColors = {
  primary:            '#E37A4D', // dark crema
  onPrimary:          '#1A140F',
  primaryContainer:   '#3B2418', // dark --crema-soft
  onPrimaryContainer: '#E8A07B',
  secondary:          '#EFE4D0', // dark ink (light solid buttons)
  onSecondary:        '#1A140F',
  background:         '#1A140F', // dark paper (ristretto)
  onBackground:       '#EFE4D0',
  surface:            '#241B14', // dark card
  onSurface:          '#EFE4D0',
  surfaceVariant:     '#2E2319',
  onSurfaceVariant:   '#BFAE94',
  outline:            '#3A2D20',
  error:              '#D86250',
  onError:            '#1A140F',
  cremaText:          '#E37A4D', // dark passes as text (6.27:1) — same as primary
  warn:               '#E0A94B',
  warnText:           '#E0A94B',
  success:            '#86A95B',
};
```

### Fonts (variant → family)
```ts
fonts: configureFonts({ config: {
  // display → Bricolage Grotesque; body → Geist; mono utility → JetBrains Mono
  displayLarge:  { fontFamily: 'BricolageGrotesque_600SemiBold' },
  headlineMedium:{ fontFamily: 'BricolageGrotesque_600SemiBold' },
  titleMedium:   { fontFamily: 'Geist_500Medium' },
  bodyMedium:    { fontFamily: 'Geist_400Regular' },
  labelSmall:    { fontFamily: 'JetBrainsMono_400Regular', letterSpacing: 1.4 }, // mono eyebrow
}})
```
- Headings use **Bricolage Grotesque 600** (the system's sans display face — the web brief's "display-serif" is superseded; the app moved to sans).
- Mono eyebrows (`invite only`, `step 01 / 04`) = `labelSmall`, uppercase, `letterSpacing ~1.4`, color `cremaText`.

## 2. Per-screen StyleSheet deltas (what the theme can't reach)

| Where | Delta |
|---|---|
| Global | `roundness: 3` in theme (≈12px on our `--r-md`); **cards/sheets** override to `borderRadius: 18` (`--r-lg`); **stamp chips** `borderRadius: 6`. |
| Buttons | contained CTA `borderRadius: 14`, `minHeight: 48`, `contentStyle={{height:48}}`; label `Bricolage 600 ~19px`. Text buttons (secondary paths) use `cremaText`. |
| TextInput | `mode="flat"`, transparent bg, `underlineColor: outline`, `activeUnderlineColor: primary`; label is our mono eyebrow (render as a real `<Text>` label above, not Paper's floating label, to match web `.cs-field`). |
| Checkbox | `Checkbox.Item` wrapper `minHeight: 48`; checked box uses `primary` fill + `onPrimary` tick, radius 6 (square, not MD circle ripple). |
| Chip (interests/segmented) | `mode="outlined"`, `selectedColor` off; selected = filled `primary` bg + `onPrimary` text (our `.cs-tag.on`); unselected outline `outline`. `minHeight: 48`. |
| SegmentedButtons (age) | outlined; selected segment `primary` fill. |
| List.Accordion (city picker) | header `minHeight: 48`, `titleStyle` Bricolage; expanded rows `minHeight: 48`, selected row bg `primaryContainer`, check in `cremaText`. |
| ActivityIndicator | `color: primary`; gate/terms loaders center in a `Surface`. |
| Progress/scroll frame (Terms) | `Surface` `borderRadius:18`, fixed max-height, bottom fade overlay (LinearGradient not needed — a plain absolute `Surface` w/ opacity works, no new dep). |

## 3. Judgment calls (confirm before export use)

1. **Rate-limit vs. code error — deliberately different.** The invalid-code error (frozen #3) is an **inline `HelperText`** style: small `error`-colored line with an ✕, directly under the code field. The rate-limit error (frozen #5) is a **boxed `warn`-toned callout** (tinted bg + border + refresh icon) on the request form — a heavier, "come back later" treatment distinct from a field-validation slip. Rationale: they're different severities/scopes (one is your input, one is your connection), so they shouldn't look identical.
2. **Post-denial hint = NEW element, flagged.** The refused-permission path is a native `Alert.alert` (not restylable). I added an **optional inline `warn` callout** on the Location selector steering to city / anywhere, tagged `NEW · eng to build` in the design. It is *not* drawn as pre-existing. Ship only if product wants it; otherwise the native alert alone stands.
3. **City picker = `List.Accordion` drill-down**, not a modal. Country row expands in place to a scrollable city list (selected row = `primaryContainer` bg + check). Keeps the whole flow in one scroll surface, matching the web city sheet's feel without a new nav layer.
4. **Invite seal.** "You're invited" pairs with the existing stamped `cs-mark` (✦) rather than new art — reuses the brand motif.
5. **Terms fallback notice = italic `warn` line** inside the scroll frame, above the summary, naming where the full Terms live — visible, not a toast, so it persists while reading.

## 4. Coverage
All 5 screens × every listed state, both themes, at ~390px:
Onboarding (welcome) · Invite (gate loader / code entry / code error / request form / rate-limit / confirmation) · Landing (profile form) · Terms (loading / live / summary-fallback) · Location (default / GPS loading / city picker / denied-hint). Native "Permission Denied" alert is OS-drawn — represented by the flagged inline hint + a footnote, not a restyle.

Renders: `ref/48-…` through `ref/52-…`.
