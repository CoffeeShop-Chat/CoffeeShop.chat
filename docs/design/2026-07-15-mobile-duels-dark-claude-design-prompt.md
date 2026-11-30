# Claude Design Prompt — Mobile Duels Dark Mode + Palette Consolidation (Café Quotidien)

> **Status: Draft — not yet run in Claude Design.** Companion to the main-tabs pass (§23 /
> `handoff/mobile-tabs-tokens.md`). Purpose: retire the mobile Duels screens' private palette
> file by mapping it onto the shared two-theme module — which requires the one thing the
> mobile port never had: **dark-mode values**.

## Context

The mobile Duels screens (`DuelsHubScreen`, `DuelScreen`) were hand-ported from the web Duels
design into a private, light-only palette file (`duelsTheme.ts`, 18 hardcoded values). They
are visually faithful in light mode — the founder called them the reference the other tabs
should match. But they cannot follow the app's theme toggle: in dark mode, Duels stays light.

**The dark design already exists on web**: this canvas contains the full dark Duels flow —
`ref/20-duels-hub-dark.png`, `ref/22-duel-gameplay-ask-dark.png`, `ref/23-duel-waiting-dark.png`,
`ref/24-duel-results-lost-dark.png`, `ref/25-duel-challenge-dark.png`,
`ref/26-duel-expired-dark.png`, `ref/27-duel-saverank-dark.png`. This prompt asks for the
**mobile mapping**, not a redesign.

The shared mobile theme (`PaperProvider`, light + dark, from the auth pass) carries the core
roles already: paper/ink/crema map to `background`/`surface`/`onSurface`/`primary`/etc., plus
custom roles `cremaText`, `warn`, `warnText`, `success`.

## The ask — a mini token sheet (handoff format), two parts

### 1. Role mapping (light must be pixel-faithful to today)
Map each `duelsTheme.ts` constant to a shared theme role, such that the **light** rendering is
visually identical to the current screens:

`paper`, `paper2`, `ink`, `ink2`, `ink3`, `crema`, `cremaDeep`, `rule`, `success`, `warn`,
`danger`, `onCrema` → which theme role each becomes. Where no existing role matches exactly
(e.g. `cremaDeep`, `ink2`), say so and specify the treatment (nearest role, or a derived
value with the derivation stated).

### 2. Dark values for the Duels-specific pieces
The web dark renders resolve most of this; the mobile-specific gaps are:
- The four **soft tint overlays** — `cremaSoft`, `successSoft`, `warnSoft`, `dangerSoft`
  (currently 8–10% rgba over light paper). Specify their dark-mode equivalents (opacity and/or
  base adjustments) so score pills, correct/incorrect states, and warnings keep their meaning
  and stay ≥ AA against dark surfaces.
- The six **avatar stamp tints** (`STAMP_TINTS`: mossy green, bark, terracotta deep, slate,
  plum, pine) — verify/adjust each for legibility of the white initial on dark backgrounds,
  or state they hold as-is.
- Any dark-specific delta the web renders show that the role mapping alone wouldn't produce
  (e.g. border/hairline weights, elevation treatment on dark).

## Constraints (binding)
- **No redesign.** Light mode must come out visually identical to the current mobile Duels
  screens. Dark mode must match the web dark renders' intent, adapted to the mobile layouts.
- No new fonts, no new libraries; values must be expressible as theme-role references or a
  small documented set of Duels-specific derived constants.
- Same vendoring format as `handoff/mobile-tabs-tokens.md` / `mobile-auth-tokens.md`, so the
  sheet drops into the same implementation pipeline.

## Explicitly out of scope
- Any layout, copy, flow, or component changes to the Duels screens.
- The four main tabs (separate sheet, §23), auth/onboarding, web.

## Deliverable ask
1. The role-mapping table (part 1) with light-fidelity notes.
2. The dark-value table (part 2) with AA verification notes.
3. Dark renders of the two mobile Duels screens (hub + gameplay) as proof, if quick.
