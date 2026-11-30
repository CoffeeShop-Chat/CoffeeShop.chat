# Claude Design Prompt — Web "Challenge to a Duel" affordance

> Hand this to **Claude Design**. Engineering (Claude Code) has already built and wired the directed-challenge flow on web; this prompt requests **only the visual design** for the small affordance + its feedback states. It continues the existing Café Quotidien export and the already-approved Trivia Duels screens.

---

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design — do not restyle or redesign anything that already exists, and do not introduce any new theme, tokens, fonts, or components beyond what the system already provides.**

### Source of truth (continue from this exact export)
`/path/to/CoffeeShop_from_claude_design_20260530_v2`

- Design language: **"Café Quotidien"** — warm paper tones, deep espresso ink, a single terracotta "crema" accent; stamped generative avatars; first-class light **and** dark mode.
- Typefaces: **Geist** (body + utility-adjacent), **JetBrains Mono** (utility/mono). **Note:** the display face was originally **Playfair Display** (serif) but has since been changed to the sans-serif **Geist**; the display typeface is the one open question — see **"Typography exploration"** below. Everything else in the type system stays as-is.
- Reuse the existing primitives and tokens exactly: the `<Phone>` frame, `<TabBar>`, the `<I name=…>` icon wrapper (per `handoff/icons.md` → lucide map), `<StampAvatar>`, the `cs-btn primary|ghost|secondary`, `cs-stamp`, `cs-tag`, `cs-body`, `h-display`, `eyebrow`, `mono` classes, the menu/overflow + toast primitives, and the CSS variables in `tokens.css` / `tokens-extra.css`.
- **Do not** add new colors, radii, shadows, or design tokens. **Do not** modify existing screens. (The **display font** is the one deliberate exception — see "Typography exploration" below; do not change any other typeface.)
- This affordance is the **sibling** of the already-designed **Trivia Duels** screens (see `docs/design/2026-05-31-trivia-duels-claude-design-prompt.md`) and the **Add-friend** affordance on discovery rows — match both.

### What this feature is (so you understand the affordance — NOT a license to add to it)
A user can **directly challenge a specific online person to a 1v1 Trivia Duel** (the async-first, 5-question, 15s-per-question duel that's already designed). This is the **directed** counterpart to the existing **"Find a duel"** matchmaking CTA on the Duels Hub. Engineering already supports it end-to-end: choosing "challenge" creates a duel against that exact user (no bot fallback) and drops the challenger into the Duels list to play their turn; the opponent sees the new duel in their own list.

### The engineering reality you're designing within (read carefully)
- The entry point lives on the **"Sitting nearby" / active-users (discover) row** — the same row that already carries: a primary **"say hi"** button, the **Add-friend** affordance, and a **⋮ overflow menu** (currently holding "Ignore").
- **The row is already full.** A 4th inline control overflows and gets clipped on both mobile and desktop widths — verified. So engineering currently parks the action as a **"Challenge to duel" item inside the ⋮ overflow menu** (with a `swords` lucide icon), exactly like the **mobile** app's `… → Challenge` flow.
- Your job: give this challenge action its **proper, theme-faithful visual treatment** and decide its **best home** within the existing row's constraints — **without** crowding/overflowing the row and **without** restyling "say hi", Add-friend, or the ⋮ menu themselves.

### Typography exploration (display font) — SEPARATE side request
This is a small parallel ask, independent of the challenge affordance above. The display typeface was **Playfair Display** (serif) and has been changed to the sans-serif **Geist** — but **the owner doesn't like the current sans-serif display font** and wants options to choose from.

- **Propose 4–6 candidate sans-serif display typefaces** that fit Café Quotidien (warm, editorial, paper-and-espresso, works in both light and dark; pairs cleanly with **Geist** body + **JetBrains Mono** utility). Favour faces with enough character to carry the large `h-display` headings (e.g. the "Sitting nearby" / rating-number / outcome-banner moments) without clashing with the warm, slightly literary tone.
- For **each** candidate give: the font name, a one-line reason it suits the system, its source/availability (ideally a Google Fonts / open-source face so it drops into the existing `index.html` font link), and any weight notes.
- Show a **small specimen of each** in context — render the **same display heading** (use "Sitting nearby" and a big rating number like `1500`) in every candidate, in both light and dark, side by side so the owner can compare at a glance.
- **Recommend one** as your top pick, but present all of them as choosable. Do **not** restyle body or mono — only the display face is in play.
- This is **font selection only**: don't otherwise redesign or re-typeset existing screens.

### STAY ON LINE — design ONLY this, in both light and dark
1. **The challenge affordance on the discover row.** Recommend and design its treatment. Likely one of: (a) a styled **"Challenge to duel" item inside the existing ⋮ overflow menu** (icon + label, default + disabled/in-flight states), and/or (b) if — and only if — it fits the row without crowding, a **compact icon-only row affordance** consistent with the Add-friend control's footprint. If you propose (b), show the full row at both mobile (~390px) and desktop widths proving nothing clips. Use the `swords` icon from the existing lucide map.
2. **In-flight state** — the moment between tap and navigation: the control shows a busy/disabled treatment with copy **"Starting duel…"**.
3. **Confirmation + failure feedback** — the existing **toast** primitive in two variants: success **"Challenge sent — Dueling {username} — open it from the list to play your turn."** and error **"Challenge failed — Could not start the duel. Please try again."**

### Explicitly OUT OF SCOPE — do NOT design these
- The Duels Hub, gameplay, results, or any duel screen (already designed — the challenge just lands the user there).
- Restyling the discover row's existing **"say hi"**, **Add-friend**, ⋮ menu, avatars, or the row layout itself.
- New challenge entry points elsewhere (chat header, profile, friends list, post/feed). If a consistent placement in those surfaces seems implied, **leave a flagged comment** rather than designing it.
- Any "accept/decline an incoming challenge" UI — that is the already-designed **"Challenge received / Your turn"** duel screen; do not re-design it here.

### Data / states contract (use these real values — don't invent fields)
- Trigger context: a single **active user** row exposing `username` and a `StampAvatar` seed. The current viewer and the target are both **anonymous-allowed** (no registration gate — anyone in the discover list can be challenged). The affordance is **never shown for bots** (TriviaBot / SupportBot).
- Control states: `idle` → `in-flight` (disabled, "Starting duel…") → resolves to either a **success toast** + navigation to the Duels list, or an **error toast** (control returns to `idle`).
- Copy is fixed as quoted above; match the system's existing button/menu/toast typography and the duel screens' tone.

### Deliverables
- The discover row in **light + dark**, showing the recommended challenge affordance in its `idle` and `in-flight` states (and, if you propose an inline icon, the full row at mobile + desktop widths with no clipping).
- The ⋮ overflow menu open, showing the "Challenge to duel" item alongside "Ignore" (if you keep it in the menu).
- The success and error **toast** variants.
- A short note recommending **(a) menu item vs (b) inline affordance**, with the rationale given the row-crowding constraint.
- **(Separate)** the **4–6 display-font candidates** as labelled specimens — same heading + rating number per candidate, light + dark, side by side — with your recommended pick called out.
