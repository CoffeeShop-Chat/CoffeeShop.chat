# Claude Design Prompt — Accessibility Contrast & Token Pass (Café Quotidien)

## Context
CoffeeShop.chat is an anonymous, location-based social chat app with the "Café Quotidien"
design system (warm paper background, espresso ink, terracotta "crema" accent; mono eyebrows,
display-serif headings, stamp chips). A pre-launch accessibility audit (2026-07-07) found the
design **fails WCAG 2.1 AA contrast** for small text in several places — the terracotta accent is
used as small body text on the light paper background at ~3.3:1 (AA requires 4.5:1). This is the
one launch item that needs a **design decision**, not just engineering: it changes token values
and the aesthetic must survive.

Engineering has already added `aria-label`s to icon-only buttons and will handle the pure-code a11y
items separately (skip link, chat `aria-live` region, heading hierarchy, migrating a custom popover
to Radix) — **do not spec those here.** This prompt is scoped to the visual/token decisions only.

## The measured failures (light theme, live axe measurements)

Current tokens (`client/src/index.css`, consumed as `hsl(var(--token))`):

| Token | Light HSL | Dark HSL |
|---|---|---|
| `--background` (paper) | `40 45% 91%` | `27 27% 8%` |
| `--foreground` (ink) | `26 31% 10%` | `39 49% 88%` |
| `--primary` (crema/terracotta) | `17 56% 51%` | `18 73% 60%` |
| `--crema-deep` | `16 59% 40%` | `18 60% 48%` |
| `--warn` | `36 62% 48%` | `38 71% 59%` |
| `--accent` | `23 61% 86%` | `21 42% 16%` |
| `--accent-foreground` | `16 59% 40%` | `18 73% 60%` |
| `--muted-foreground` | `28 20% 29%` (passes ~7:1) | `36 25% 66%` (passes) |

Failing / borderline pairs, **light theme**:
- **`--primary` as small text on `--background` ≈ 3.31–3.73:1 → FAILS AA.** Live-measured: the mono eyebrow "—— anonymous café ——" 3.31, the "Start brewing" CTA label 3.73, a "№ 037" label 3.73. Used widely as small text: eyebrow/section labels, TOS/legal links, `text-primary` accents throughout.
- **`--warn` as small text on `--background` ≈ ~3:1 → FAILS AA** (e.g. the "Reconnecting…" chat label).
- **`--accent-foreground` on `--accent` ≈ ~4:1 → borderline**, confirm/adjust to ≥4.5.

Dark theme `--primary` (`18 73% 60%`) on dark bg passes — the problem is light-theme small text.

## Scope — the design decisions we need (nothing else)

### 1. An accessible "crema text" color (the core ask)
Give us HSL token value(s) so **terracotta-colored small text** meets **AA 4.5:1 on `--background`** in
**both** light and dark themes, while keeping the warm crema character. Likely shape: reserve
`--primary` (`17 56% 51%`) for **large/bold text, button fills** (where it's a background paired with
`--primary-foreground` — that pairing is fine), and **non-text accents/borders**; route **small text**
to a darker token (e.g. tune `--crema-deep`, currently `16 59% 40%` — verify it clears 4.5:1 and looks
right as link/eyebrow text). Deliverable: the exact HSL for the small-text token in light + dark, and a
one-line rule for "when to use `--primary` vs the text token."

### 2. `--warn` small-text variant
Either a darker `--warn` value that clears 4.5:1 as small text on paper, or a clear rule to only use
`--warn` for large/bold/icon usage (with the small "Reconnecting…" style switched to the accessible variant).

### 3. `--accent-foreground` on `--accent`
Nudge the pair to a comfortable ≥4.5:1 (it's used in the login note box).

### 4. Dark-mode surface tokens
A few dialogs/headers hardcode `bg-white` (report dialogs, the app header), which breaks in dark mode
(light `--foreground` text on a white surface). Tell us which theme token these surfaces should use
(`--card`? `--popover`? `--background`?) so they're correct in both themes — engineering will swap the
literals for the token you choose.

### 5. App header search & settings icons — keep or cut?
The main app header renders a **search** and a **settings** icon button that currently do nothing (no
action wired). Product/design call: should they (a) be wired to a real destination — and if so, what —
or (b) be removed? Give a recommendation consistent with the app's navigation.

### 6. Onboarding form-control labels
The onboarding "Start brewing" flow has an Age select, a Gender select, a "Looking for" textarea, and a
Username input whose only visible cue is a decorative mono section label ("03 · looking for") that isn't
programmatically tied to the control. Propose an accessible label treatment that fits the aesthetic —
either visible labels styled as the mono eyebrows, or visually-hidden labels — so both sighted and
screen-reader users get a name for each control without breaking the current minimalist layout.

## Constraints
- **Theme-faithful to Café Quotidien** — keep the warm-paper / espresso / crema feel; this is a
  contrast correction, not a re-skin. Prefer tuning existing tokens over inventing new colors.
- **Both themes** — every value must be given for light **and** dark, and must pass at the relevant
  WCAG threshold: **4.5:1** normal text, **3:1** large text (≥24px, or ≥18.66px bold), **3:1** for
  UI/icon boundaries.
- **Token-first** — deliver updated `--*` HSL values (the `X Y% Z%` triplet form used in
  `client/src/index.css` lines ~11–34 light / ~52–75 dark) plus a short "which token for which usage"
  mapping, so engineering can apply it as a token change rather than per-component edits.
- Web is primary (Tailwind/shadcn). Note any values the **mobile** `react-native-paper` theme should
  mirror for parity, but web is the deliverable surface.

## Deliverable
Updated HSL token values (light + dark) that make all pairs above pass AA, a usage rule for
`--primary` vs the new small-text token, the two surface-token / warn decisions, the app-header
search/settings recommendation, and the onboarding label treatment — enough for engineering to apply
as a focused `index.css` token change plus a handful of literal→token swaps.
