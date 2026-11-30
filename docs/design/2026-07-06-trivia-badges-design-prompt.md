# Claude Design Prompt — Trivia Badges (Café Quotidien)

## Context
CoffeeShop.chat is adding public trivia badges: per-category titles ("Tech Genius",
"Science Guru") earned by skill + regular play in trivia duels. Engineering has
shipped the feature with placeholder styling; this prompt requests final visuals,
faithful to the existing Café Quotidien design system (stamp chips, mono eyebrows,
display serif headings, warm café palette).

Badge display names (one per interest category): Tech Genius, Sports Legend,
Science Guru, Philosophy Sage, Politics Pundit, Gaming Master, Music Maestro,
Art Connoisseur, Literature Laureate, Movie Buff, Globe Trotter, Food Aficionado,
Fitness Champion, Photography Pro, Anime Otaku.

## Scope — exactly three elements, web + mobile variants each. Nothing else.

### 1. Compact badge chip
- Appears inline next to the username on: the active-users list row, the chat
  header, and friend rows. Must coexist with the existing distance label and
  bot tag without crowding a one-line row.
- Shows ONE badge name (the holder's primary) plus an optional "+N" overflow
  count when the user holds more badges.
- Needs a small badge glyph (currently a medal/award icon placeholder).
- Mobile variant: react-native-paper Chip-sized, one line, ~24px tall.

### 2. Profile badge list
- The full set of a user's active badges (1–15 chips) shown on the public
  profile dialog (web) / profile view (mobile). Wraps to multiple lines.

### 3. Badge progress section (own profile)
- Per-category progress cards: category name or earned chip, "73/100 answers ·
  81% accuracy" stat line, a progress bar toward the answer floor, and two
  special states: DORMANT ("play a Technology duel to reactivate Tech Genius")
  and unregistered hint ("Register to display earned badges").

## Constraints
- Theme-faithful to Café Quotidien; reuse existing tokens (rounded-stamp,
  font-mono eyebrow styles, primary/muted palette). No new colors unless the
  system demands a badge accent.
- Badges are text-first (names carry the meaning); the glyph is secondary.
- Must read at 9–11px chip type sizes on dense list rows.
- Deliver: web (Tailwind/shadcn idiom) + mobile (react-native-paper idiom)
  specs for all three elements, light + dark.
