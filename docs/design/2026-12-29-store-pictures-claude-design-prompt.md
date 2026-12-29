# Claude Design Prompt — Store pictures (Google Play and the App Store)

> Hand this to **Claude Design**. It asks for the pictures on the two store pages. Engineering
> supplies the real app screenshots that go inside the frames and exports the final files.

## Why this exists

The app is about to go on Google Play and the App Store (version 1.7). Google requires a banner
("feature graphic") and at least two phone screenshots. Apple requires iPhone screenshots. The app
itself does not change.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do not
restyle the app or introduce new colours, fonts or a new logo.**

### Source of truth
- Design language: **"Café Quotidien"**: warm paper tones, espresso ink, one terracotta "crema"
  accent, generated avatars, light **and** dark mode.
- Token sheets: `docs/design/2026-07-11-mobile-auth-tokens.md` and
  `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- The cup mark and app icon as they are (`mobile/assets/icon/app-icon.svg`), and the wordmark
  "coffeeshop." in Young Serif with its terracotta full stop.
- Fonts: Young Serif for the wordmark only, Bricolage Grotesque SemiBold, Geist, JetBrains Mono.

### STAY ON LINE: design ONLY these

**1. Feature graphic (Google Play).** Exactly **1024 × 500 px**, no transparency.
- The cup mark, the wordmark, and one line: "Slow talk with people nearby".
- Google may crop the edges or lay a play button over the middle: keep words and mark clear of the
  outer 10 %, and the picture must still work with the centre partly covered.
- Readable when shown about 330 px wide.

**2. One screenshot frame, used for five pictures.** A caption above a real app screen.

| # | App screen inside | Caption |
|---|---|---|
| 1 | Discover: people list | See who is around |
| 2 | A private chat | Talk at your own pace |
| 3 | Feed: short notes | Leave a note for the neighbourhood |
| 4 | A trivia duel | Settle it with trivia |
| 5 | Settings: privacy | No real name needed |

Two sizes of the same frame:
- **Google Play:** 1080 × 1920 px
- **iPhone 6.9-inch:** 1320 × 2868 px

Leave a clearly marked, empty area for the app screen and give its exact position, size and corner
radius, so engineering can place the real screenshots. Do not draw or invent app screens.
Pictures 1 to 4 use the light theme, picture 5 the dark theme.

### Rules from the stores
- No prices, "free", "best", "No. 1", awards, ratings, "download now" or store badges.
- No Google, Apple or Android logos. If you show a phone outline, make it a plain one.
- No photos of people and no invented reviews or numbers.
- **Do not use the words "anonymous", "strangers", "random" or "dating".** Apple refuses apps that
  look like random or anonymous chat.
- Captions stay as written above. If one does not fit, say so instead of rewording it.

### Deliver
- The feature graphic.
- The frame in both sizes, shown with all five captions, with the measurements of the empty area.
- Text contrast of at least 4.5 : 1.

## After the design is back

Engineering takes the five screenshots from version 1.7 on a local server with made-up accounts
(never real people), places them in the frames, exports PNG files without transparency and gives
them to the founder to upload.
