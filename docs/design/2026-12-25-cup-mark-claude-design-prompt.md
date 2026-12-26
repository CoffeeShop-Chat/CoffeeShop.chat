# Claude Design Prompt — One cup everywhere (the speech-bubble cup as the logo)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the asset pipeline and
> will replace the files after the design is back; this prompt requests **only the
> drawing and its placements**. It continues the existing Café Quotidien export.

## Why this exists

On 25 December 2026 the Android status bar icon was redrawn as a coffee cup whose lower
corner ends in a speech-bubble tail ("design C",
`mobile/android/app/src/main/res/drawable/ic_stat_coffeeshop.xml`). The founder likes it
and wants every coffee cup in the product redrawn from it.

Today the product shows **five different cups**:

| Where | File | What it is today |
| --- | --- | --- |
| Website landing page | `client/src/components/ui/CoffeeMark.tsx` (+ `.cs-cup` rules in `client/src/index.css`) | Line-art cup, crema coffee, three animated wisps |
| Share card | `client/public/assets/og-card.svg` / `og-card.png` | The same line-art cup, large |
| Loose logo files | `client/public/assets/logo-cup-light.svg`, `logo-cup-dark.svg`, `assets/icons/logo-cup.svg` | The same line-art cup (not referenced by code) |
| Browser tab | `client/public/favicon.svg` | A sage-and-brown gradient cup from before the redesign |
| Browser notification, PNG tab icon | `client/public/favicon.png` (used by `firebase-messaging-sw.js`) | A tan cup on a brown gradient, from the first version |
| Web app header | `client/src/components/main/AppHeader.tsx` | The coffee emoji before "Coffeeshop" |
| App icon (Android) | `mobile/android/app/src/main/res/mipmap-*/ic_launcher*.png`, source `mobile/assets/icon/app-icon.svg` | Outlined paper cup on ink, two crema wisps |
| App icon (iPhone), store icon | `mobile/ios/CoffeeShopMobile/Images.xcassets/AppIcon.appiconset/AppIcon.png`, `mobile/assets/icon/play-store-icon-512.png` | The same outlined cup |
| Welcome button | `mobile/src/screens/auth/OnboardingScreen.tsx` | Android: icon-font `coffee`; iPhone: a cup built from three views |
| Sign-up step 2 | `mobile/src/screens/auth/LandingScreen.tsx` | Icon-font `coffee`, 40 px, in a tinted tile |
| iPhone launch screen | `mobile/ios/CoffeeShopMobile/LaunchScreen.storyboard` | No mark: the React Native placeholder text on white |
| Android status bar | `ic_stat_coffeeshop.xml` | **Already the new cup** |

## Prompt to Claude Design

You are extending an existing, approved design system. **Keep the colours and keep the
steam animation. Change only the drawing of the cup.**

### Source of truth
- Design language: **"Café Quotidien"**: ink `#221912`, paper `#F2EBDD`, card `#E8DEC9`,
  terracotta crema `#C8623B` (dark mode: `#1A140F`, `#EFE4D0`, `#E37A4D`).
- The drawing to start from, on a 24 x 24 grid:
  - cup (filled): `M4.5 9.5h12V15a4.5 4.5 0 0 1-4.5 4.5H9.5L6 22v-3.2A4.5 4.5 0 0 1 4.5 15z`
  - handle (2 unit stroke): `M16.5 11h1a2.3 2.3 0 0 1 0 4.6h-1`
  - steam (2 unit strokes): `M8.5 3c-1 1.2 1 2.3 0 3.6` and `M12.5 3c-1 1.2 1 2.3 0 3.6`
- The animation to keep: each wisp rises and fades over 3.4 s, staggered by 0.5 s, and
  holds still under `prefers-reduced-motion`.

### Deliverables
1. **The mark**, as one family from one drawing, with rules for when each cut is used:
   a one-colour cut that survives at 16 px, and a cut for 40 px and up that carries the
   crema steam.
2. **Colourways**: light, dark, on ink (app icon), one colour on crema.
3. **App icon**: iPhone, Android adaptive shapes (circle, squircle, rounded square), an
   Android themed-icon (monochrome) layer, the 512 px store icon.
4. **Website**: tab icon, browser notification icon, landing page (animated), header inside
   the web app, share card.
5. **Inside the app**: welcome button icon, the sign-up step 2 tile, an iPhone launch
   screen (light and dark; it cannot animate), the Android status bar for reference.
6. Before and after wherever today's asset is off-brand.

### Explicitly OUT OF SCOPE
- New colours. (A font for the name was added later at the founder's request; see Result.)
- The bean mark for Beans, the coffee-ring stain on the error pages, the location glyphs.
- Email templates (they still use the coffee emoji on an older brown header; restyling
  them is a separate job — say so, do not design it).
- Store screenshots and feature graphics.

## Result

Canvas: *CoffeeShop — One cup everywhere (logo redesign)*, private to the founder.
Decisions it records:

- **One silhouette**: a solid cup, a handle, a bubble tail at the lower left. Never outlined.
- **Two cuts.** *Glyph* (under 40 px): two 2-unit wisps, one colour — the status bar
  drawing unchanged. *Display* (40 px and up): three 1.3-unit wisps in crema —
  `M7.5 7.6C6.3 6.1 8.9 5.1 7.5 3.1`, `M10.5 7.6C9.3 5.9 11.9 4.9 10.5 2.6`,
  `M13.5 7.6C12.3 6.1 14.9 5.1 13.5 3.1`.
- **Steam moves only on the landing page**, display cut, today's timing. In CSS the rise
  is `translateY(1px)` → `translateY(-1.25px)` in the 24-unit drawing (the old values, 4 px
  and -5 px, were for a 96-unit drawing).
- **App icon**: paper cup, crema steam, ink ground; the mark fills about 60% of the width
  so it stays inside Android's safe area. The glyph cut is the themed-icon layer.
- **Tab icon**: glyph cut in paper on an ink tile, so it reads on light and dark tabs.
- **Browser notification**: the app icon.
- **Web app header**: the glyph replaces the emoji.
- **iPhone launch screen**: the display cut, still, on paper (dark: on `#1A140F`).
- **The name's font** (founder's choice on the canvas, 25 December 2026): **Young Serif**
  (regular; the family has one weight), for the name only — "coffeeshop." on the website
  landing page, "CoffeeShop.Chat" on the app's welcome screen, "Coffeeshop" in the web
  app header, and the word "Coffeeshop" inside the heading "Welcome to Coffeeshop!"
  (shown on the canvas for the founder to judge; not yet confirmed). Never in running
  text, buttons or notifications. Headlines, text and
  labels keep Bricolage Grotesque, Geist and JetBrains Mono. This is a fourth font: the
  website loads it from Google Fonts with the other three, and the app needs the OFL font
  file in `mobile/assets/fonts/`.
- No new colour token.
