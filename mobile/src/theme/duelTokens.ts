// ─────────────────────────────────────────────────────────────────────────────
// Duels-derived tokens — the ONLY non-role palette values the Duels screens need.
// Retires the old light-only Duels palette module (18 hardcoded hex): every other
// colour in DuelsHubScreen/DuelScreen is now a direct useAppTheme().colors.* read.
//
// 7 values, both themes (sheet §3). Light values are pixel-faithful to the retired
// palette; dark values are from the BINDING vendored sheet
// docs/design/2026-07-15-mobile-duels-dark-tokens.md. Detect dark via `theme.dark`.
// ─────────────────────────────────────────────────────────────────────────────
import type {AppTheme} from './cafeQuotidien';

export const duelTokens = (t: AppTheme) => ({
  ink3: t.dark ? '#9E8C77' : '#8A7867', // hint/mono only (never body)
  cremaDeep: t.dark ? '#C4623A' : '#A24A2A', // pressed/active fill (primary −12% L)
  cremaSoft: t.dark ? '#3B2A20' : '#F3E1D6',
  successSoft: t.dark ? '#2E3423' : '#E4E8D7',
  warnSoft: t.dark ? '#38301F' : '#F3E6CE',
  dangerSoft: t.dark ? '#382019' : '#F1DAD5',
  stampPine: t.dark ? '#415850' : '#3C5148',
});

// Deterministic stamp tint for an avatar, derived from a name. The five non-pine
// tints are held from the retired duelsTheme.ts palette to keep light mode
// pixel-faithful — do NOT apply sheet §2b's literal "today" hexes: that table
// mis-states 4 of the 6 actual values, so swapping them in visibly regresses
// light mode. Pine is theme-swapped via duelTokens(t).stampPine (lifted +4% L in
// dark so the tile edge separates from the dark surface). Bots use the accent
// (theme.colors.primary), which itself flips light↔dark.
const STAMP_TINTS = [
  '#5D7A38', // mossy green
  '#8A5A2A', // bark
  '#7A3B2A', // terracotta deep
  '#4A5A6A', // slate
  '#6A4A6A', // plum
  // pine — appended from duelTokens(t).stampPine so it follows the theme
];

export function stampTint(
  name: string,
  isBot: boolean | undefined,
  t: AppTheme,
): string {
  if (isBot) {
    return t.colors.primary;
  }
  const tints = [...STAMP_TINTS, duelTokens(t).stampPine];
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return tints[h % tints.length];
}

export function initialOf(name: string): string {
  const trimmed = (name || '?').trim();
  return (trimmed[0] || '?').toUpperCase();
}

// White stamp-initial per token sheet §2b — all six tints hold ≥4.5:1 with it.
export const STAMP_INITIAL_COLOR = '#FFF7EE';
