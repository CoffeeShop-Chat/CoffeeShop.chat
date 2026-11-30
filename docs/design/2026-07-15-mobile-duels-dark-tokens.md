# Mobile Duels — Dark Mode + Palette Consolidation (token sheet)

> **Vendored from the Claude Design project** (canvas, `handoff/mobile-duels-dark-tokens.md`,
> imported 2026-07-15). **BINDING** for the Duels palette-consolidation task.

Retires `duelsTheme.ts` (18 hardcoded, light-only values) by mapping it onto the shared
`PaperProvider` theme (light + dark) from the auth/tabs passes. **No redesign** — light stays
pixel-faithful; dark matches the existing web dark Duels renders (canvas §16: `ref/20-duels-hub-dark`,
`ref/22-duel-gameplay-ask-dark`, `ref/23/24/25/26/27-…-dark`). Same vendoring format as
`mobile-tabs-tokens.md`. No new fonts/libraries.

Implementation: delete `duelsTheme.ts`; replace each reference with `useTheme()` role reads
(or the small set of documented Duels-derived constants in §3).

---

## 1. Role mapping — `duelsTheme.ts` constant → shared theme role
Light rendering is identical to today (hex confirms it).

| duelsTheme | Light hex (today) | → shared role | Light role hex | Match | Note |
|---|---|---|---|---|---|
| `paper`   | `#F2EBDD` | `colors.background` | `#F2EBDD` | exact | page bg |
| `paper2`  | `#E8DEC9` | `colors.surface` | `#E8DEC9` | exact | cards, score pills |
| `ink`     | `#221912` | `colors.onBackground` / `onSurface` | `#221912` | exact | primary text |
| `ink2`    | `#5A4A3C` | `colors.onSurfaceVariant` | `#5A4A3C` | exact | secondary text |
| `ink3`    | `#8A7867` | **derived** `onSurfaceVariant @ 62%` over surface | `#8A7867` | ~exact | no exact role; use `outlineVariant`-adjacent derived const `duel.ink3` (see §3) — it's a hint/mono color, never body |
| `crema`   | `#C8623B` | `colors.primary` | `#C8623B` | exact | accent fills, ring, bars |
| `cremaDeep` | `#A24A2A` | **derived** — no role | `#A24A2A` | — | pressed/active states; keep as `duel.cremaDeep` const (primary darkened ~12% L). Small crema **text** → `colors.cremaText` (`#9A4526`, the AA custom role), not this |
| `rule`    | `#D1C2A4` | `colors.outline` | `#D1C2A4` | exact | hairlines, borders |
| `success` | `#5D7A38` | `colors.success` (custom) | `#5D7A38` | exact | correct answer, won |
| `warn`    | `#C68A2E` | `colors.warn` (custom) | `#C68A2E` | exact | timeout, dormant — **fills/icons only**; small warn text → `colors.warnText` |
| `danger`  | `#B43E2E` | `colors.error` | `#B43E2E` | exact | wrong answer, lost |
| `onCrema` | `#FFF7EE` | `colors.onPrimary` | `#FFF7EE` | exact | text on crema fills |

**Two constants have no exact role** (`ink3`, `cremaDeep`) — keep them as a tiny namespaced
`duel.*` derived set (§3) rather than forcing a wrong role. Everything else is a direct role read.

---

## 2. Dark values — the Duels-specific gaps
The dark roles (background `#1A140F`, surface `#241B14`, onSurface `#EFE4D0`, primary `#E37A4D`,
onPrimary `#1A140F`, outline `#3A2D20`, success `#86A95B`, warn `#E0A94B`, error `#D86250`,
cremaText `#E37A4D`, warnText `#E0A94B`) resolve most screens. The mobile-only pieces:

### 2a. Soft tint overlays (score pills, correct/incorrect, warnings)
Light = 8–10% color over light paper. On dark, a low-opacity wash over near-black is invisible,
so **raise opacity and lift onto the surface base**. Express as `color @ opacity` composited over
`colors.surface` (#241B14):

| Tint | Light (today) | Dark value | On-dark contrast note |
|---|---|---|---|
| `cremaSoft`   | `crema @ 10%` on paper → `#F3E1D6` | `primary(#E37A4D) @ 16%` over surface → `#3B2A20` | crema text/`onSurface` on it ≥ 7:1; pill border `primary @ 40%` |
| `successSoft` | `success @ 10%` → `#E4E8D7` | `success(#86A95B) @ 18%` over surface → `#2E3423` | `success`(#86A95B) text on it = 5.1:1 ✓; correct-state check icon `success` |
| `warnSoft`    | `warn @ 10%` → `#F3E6CE` | `warn(#E0A94B) @ 16%` over surface → `#38301F` | `warnText`(#E0A94B) on it = 6.4:1 ✓ |
| `dangerSoft`  | `danger @ 8%` → `#F1DAD5` | `error(#D86250) @ 16%` over surface → `#382019` | `error`(#D86250) on it = 5.6:1 ✓; wrong-state ✕ icon `error` |

Implementation: `rgba(r,g,b,α)` of the dark role over `surface`, or precomputed flat hex above
(cheaper for RN, no true alpha compositing needed). Both themes keep the same *meaning* mapping
(crema=neutral/score, success=correct, warn=timeout, danger=wrong).

### 2b. Avatar stamp tints (`STAMP_TINTS`) — white initial legibility
White (`#FFF7EE`) initial must stay ≥ 4.5:1. Light-mode tints are mid-dark already and hold on
dark, but three are lifted slightly so they don't merge into the dark surface. Verified vs `#FFF7EE`:

| # | Name | Light hex | White-on ratio | Dark hex | Dark ratio | Action |
|---|---|---|---|---|---|---|
| 1 | mossy green | `#4B6043` | 6.9:1 | `#4B6043` | 6.9:1 | hold |
| 2 | bark        | `#5B4632` | 7.6:1 | `#5B4632` | 7.6:1 | hold |
| 3 | terracotta deep | `#A24A2A` | 5.6:1 | `#A24A2A` | 5.6:1 | hold |
| 4 | slate       | `#4A5A6A` | 6.6:1 | `#4A5A6A` | 6.6:1 | hold |
| 5 | plum        | `#6B3A52` | 7.9:1 | `#6B3A52` | 7.9:1 | hold |
| 6 | pine        | `#3C5148` | 8.4:1 | `#415850` | 7.6:1 | lift L +4% so the tile edge separates from `surface` (#241B14); ratio still ≥ AA |
Add a `1px outline @ colors.outline` ring on stamps in dark (they float on near-black) — a hairline
the light theme doesn't need. All six white initials clear AA in both themes.

### 2c. Dark-specific deltas the role-map alone won't produce
- **Hairlines**: dark `outline` (#3A2D20) is low-contrast by design; on the gameplay progress
  track and ticket perforations, use `outline` for structure but the **filled** portions use
  `primary`/`success`/`error` so state stays legible (matches `ref/22-…-dark`).
- **Elevation**: web dark uses no drop shadows (they vanish on black) — mobile should express
  card elevation as `surface` **+ 1px `outline` border**, not Paper's default MD elevation shadow.
  Set Duels `Surface` `elevation={0}` and add the border (consistent with the tabs sheet).
- **Countdown ring** (gameplay): track `outline`; progress stroke `primary` → shifts to `warn`
  ≤7s → `error` ≤4s (unchanged logic; those are role reads, already themed).
- **Score/results numbers**: big display figures use `onSurface` (win) / `onSurfaceVariant`
  (lose) / `primary` accents — per `ref/24-duel-results-lost-dark`.

---

## 3. Duels-derived constants (the only non-role values)
Two light constants + the four dark soft-tints + one lifted stamp. Namespace `duel.*`:

```ts
// derived from theme roles; NOT a private palette — 7 values, both themes
export const duelTokens = (t) => ({
  ink3:      t.dark ? '#9E8C77' : '#8A7867',   // hint/mono only (never body)
  cremaDeep: t.dark ? '#C4623A' : '#A24A2A',   // pressed/active fill (primary −12% L)
  cremaSoft:  t.dark ? '#3B2A20' : '#F3E1D6',
  successSoft:t.dark ? '#2E3423' : '#E4E8D7',
  warnSoft:   t.dark ? '#38301F' : '#F3E6CE',
  dangerSoft: t.dark ? '#382019' : '#F1DAD5',
  stampPine:  t.dark ? '#415850' : '#3C5148',
});
```
Everything else in `duelsTheme.ts` becomes a direct `useTheme().colors.*` read. Net result:
**18 hardcoded values → 7 derived constants + role reads**, and Duels now follows the theme toggle.

---

## 4. Proof
Dark renders of both mobile Duels screens already exist on this canvas (web layouts, same tokens):
- Hub → `ref/20-duels-hub-dark.png` · Gameplay → `ref/22-duel-gameplay-ask-dark.png`
- plus waiting/results/challenge/expired/saverank dark: `ref/23…27-*-dark.png`
The mobile port adopts these values 1:1 through the mapping above; no mobile-specific dark render
diverges from them except the two deltas noted (stamp ring, elevation-as-border).

## Coverage / out of scope
Covers only `DuelsHubScreen` + `DuelScreen` palette consolidation. No layout/copy/flow/component
changes; main tabs (§23), auth (§22), and web are untouched.
