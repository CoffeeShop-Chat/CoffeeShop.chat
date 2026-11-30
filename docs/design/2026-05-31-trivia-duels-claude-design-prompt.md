# Claude Design Prompt — Trivia Duels (Phase 1)

> Hand this to **Claude Design**. It designs the new Trivia Duels screens **in continuation of** the existing Café Quotidien export. Engineering (Claude Code) has already built the backend + client logic; this prompt requests **only the visual design** for the screens that logic needs.

---

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design — do not restyle or redesign anything that already exists, and do not introduce any new theme, tokens, fonts, or components beyond what the system already provides.**

### Source of truth (continue from this exact export)
`/path/to/CoffeeShop_from_claude_design_20260530_v2`

- Design language: **"Café Quotidien"** — warm paper tones, deep espresso ink, a single terracotta "crema" accent; **Playfair Display** (display), **Geist** (body), **JetBrains Mono** (utility); stamped generative avatars; first-class light **and** dark mode.
- Reuse the existing primitives and tokens exactly: the `<Phone>` frame (390×844, `.cs-phone`), `<TabBar>`, the `<I name=…>` icon wrapper (per `handoff/icons.md` → lucide map), `<StampAvatar>`, the `cs-btn primary|ghost|secondary`, `cs-stamp`, `cs-tag`, `cs-body`, `h-display`, `eyebrow`, `mono` classes, and the CSS variables in `tokens.css` / `tokens-extra.css` (`--paper`, `--paper-2`, `--ink`, `--ink-2/3`, `--crema`, `--crema-deep`, `--crema-soft`, `--rule`, `--success`, `--warn`, `--danger`, radii `--r-*`, shadows `--shadow-*`).
- **Do not** add new colors, fonts, radii, shadows, or design tokens. **Do not** modify existing screens.
- These new screens are the **competitive sibling** of the existing solo-trivia screens — match their visual language: `ScreenChatTrivia` (`screen-chat.jsx`) and `ScreenTriviaResults` (`screen-bots.jsx`), plus the `19-trivia-gameplay.png` reference.

### What this feature is (so you understand the screens — NOT a license to add to it)
**Trivia Duels** = async-first **1v1** trivia. Two players answer the **same fixed set of 5 questions**, each question on a **15-second countdown**, scored by correctness **and speed** (faster = more points). Scores are compared head-to-head. If no live opponent is available it falls back to async ("play your turn, we'll notify them") or to a clearly-labeled **DuelBot**. Players have a persistent **Glicko rating** and a **W/L/D record + win streak**, all tied to their anonymous identity.

### STAY ON LINE — design ONLY these screens
Design every screen below in **both light and dark**. Do not add, merge, split, or invent screens or flows beyond this list.

1. **Duels Hub** — entry screen. Shows: the player's **rating** (large display number, e.g. `1500`), their **W–L–D record + current win streak**, a primary **"Find a duel"** CTA, and an **"Active duels" list** where each row shows the opponent (StampAvatar or a "DuelBot" mark), a status chip — one of **"Your turn"**, **"Waiting on them"**, **"Finished · you won/lost/drew"** — and a compact score. Include the **empty state** ("No duels yet — challenge someone").
2. **Finding an opponent** — the matchmaking/loading moment, with three copy variants of the same screen: (a) **matched live**, (b) **no one around → playing DuelBot** (clearly labeled as the bot), (c) **challenge sent → "we'll ping you when they play"** (async).
3. **Duel question (gameplay)** — `Q n / 5`, a clearly visible **15-second countdown** (ring or bar), the question, **4 answer options**, the running **score**, and a subtle live-vs-async opponent indicator. Include its in-screen states: **correct** (show `+points` with the speed bonus), **incorrect** (reveal the correct answer), and **timeout**.
4. **Waiting for opponent (async)** — shown after the player finishes their run but the opponent hasn't: "Your run's in — **N pts**. Waiting for **{opponent}** to play."
5. **Versus results** — the payoff screen. An **outcome banner** (**You won 🏆 / You lost / Draw**), a big head-to-head score line **"You {yourScore} — {opponentScore} {opponent}"** (opponent label is a username or **DuelBot**), a **per-question comparison** list (each row: the question + **your ✓/✗ and points** vs **their ✓/✗ and points**), and the **rating change** for human duels (e.g. `+18 → 1518`); for **bot duels** show "Practice · rating unchanged" instead. Primary **Rematch** CTA + secondary **Back to Duels**.
6. **Challenge received / Your turn** — async inbound: "**{user}** challenged you to a duel" with a Play/Accept CTA. Include the **push-notification / toast** variant of this nudge.
7. **Duel expired (no-contest)** — "This duel expired — **{opponent}** didn't play in time. No rating change."
8. **Save your rank (registration prompt)** — a contextual, loss-aversion card shown to an **anonymous** player who has built up a rating/streak: **"Save your rank — don't lose your {N} wins"** with a **Create account** CTA. Continue the existing auth/registration visual language; this is a card/sheet, not a new auth flow.

### Explicitly OUT OF SCOPE — do NOT design these (later phases / not built)
Leaderboards, leagues/seasons, daily challenge, live group rooms (N-player), a chat-message "challenge this person" entry point, profile/stats redesigns, or any new navigation beyond surfacing **Duels** in the existing tab system. If any of these seem implied, **leave a flagged comment** rather than designing them.

### Data contract (use these real values/states — don't invent fields)
- Rating: integer (new player = **1500**). Record: `wins` / `losses` / `draws`; `currentWinStreak`.
- Gameplay: `Q index/total` (total = 5); per-question **15s** timer; points = **base 100 + up to 100 speed bonus**; wrong/timeout = **0**.
- Result: `outcome` ∈ `won | lost | draw`; `yourScore`, `opponentScore`, `opponentUsername` (or DuelBot); `isBotOpponent` (→ "rating unchanged"); per-question `yourCorrect/yourPoints` vs `opponentCorrect/opponentPoints`.
- Async states: challenge-sent, your-turn, waiting-for-opponent, expired (no-contest).

### Deliverables (mirror the existing export's structure)
1. **`screen-duels.jsx`** — the primary deliverable: all screens above as `function ScreenDuel…({ dark = false })` components wrapped in `<Phone dark={dark}>`, in the exact style/structure of the existing `screen-*.jsx` files. Light **and** dark for each. Register them on the canvas the same way existing screens are registered (e.g. in `design-canvas.jsx` / `screens.bundle.jsx`).
2. **Additive handoff updates** (append — do **not** rewrite existing entries):
   - `handoff/copy.md` — every duel string, per screen and per state.
   - `handoff/states.md` — the duel loading / empty / waiting / expired / error states.
   - `handoff/components.md` — **only** if a genuinely new recipe is unavoidable (e.g. the countdown ring or the versus-score block); otherwise reuse existing recipes and say so.
3. **`ref/` PNG renders** of each new screen in light + dark, numbered continuing the existing sequence (e.g. `20-duels-hub-*`, `21-duel-gameplay-*`, `22-duel-results-*`, …).

### Rules
- Theme fidelity over novelty: if a choice isn't already established in the system, prefer the closest existing pattern; if truly ambiguous, **leave a comment flag** — do not improvise a new direction.
- Every screen in **both** light and dark.
- No new features, tabs, or flows beyond the eight screens listed.

---

## Notes for engineering (not part of the Claude Design prompt)
- These designs map 1:1 to the shipped Phase 1 logic: web `client/src/pages/duels.tsx`, mobile `mobile/src/screens/main/DuelsHubScreen.tsx` + `DuelScreen.tsx`, and the REST/WS surface in `docs/01_development/06_api_and_websocket.md`. The current screens use placeholder styling; the Claude Design output replaces that styling without changing the data flow.
- When the designs return, transcribe them into the existing components (don't re-architect) per the handoff process.
