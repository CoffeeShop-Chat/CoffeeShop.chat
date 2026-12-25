# Bundled Font Licenses (SIL Open Font License 1.1)

All five TTFs bundled under `mobile/assets/fonts/` are licensed under the
[SIL Open Font License, Version 1.1](https://openfontlicense.org). The OFL
permits bundling, embedding, and redistribution (including in a compiled
mobile app) without royalty, provided the font names and this notice are
preserved. Full license text: https://openfontlicense.org

Each font below was verified as a genuine **static** (non-variable) TTF —
`fvar` table absent, correct `OS/2.usWeightClass`, single named instance —
via `fontTools.ttLib` before being committed.

---

## Bricolage Grotesque — SemiBold (600)

- **File:** `BricolageGrotesque_600SemiBold.ttf`
- **Family / style:** Bricolage Grotesque SemiBold, Regular (static instance; not the variable font)
- **Version:** 1.001
- **Copyright:** Copyright 2022 The Bricolage Grotesque Project Authors (https://github.com/ateliertriay/bricolage)
- **Designer:** Mathieu Triay
- **Source URL (fetched from):**
  `https://raw.githubusercontent.com/ateliertriay/bricolage/main/fonts/ttf/BricolageGrotesque-SemiBold.ttf`
- **Why this source, not Google Fonts:** the `google/fonts` repo (`ofl/bricolagegrotesque/`)
  only ships the variable font
  (`BricolageGrotesque[opsz,wdth,wght].ttf`), which Android would render at its
  default instance (~ExtraBold at the 96pt optical-size axis default per
  `METADATA.pb`, not a clean weight 600). `google/fonts` confirms this family's
  upstream repository is `https://github.com/ateliertriay/bricolage`
  (`ofl/bricolagegrotesque/upstream_info.md`, commit
  `84745e5b96261ae5f8c6c856e262fe78d1d6efdd`), and that repo publishes true
  static builds under `fonts/ttf/`, including `BricolageGrotesque-SemiBold.ttf`.
- **Verification:** `file` → `TrueType font data`. `fontTools` → `fvar` table
  absent (not variable), `name.getDebugName(1)` = "Bricolage Grotesque
  SemiBold", `OS/2.usWeightClass` = 600.
- **License notice (from upstream `OFL.txt`):**
  > Copyright 2022 The Bricolage Grotesque Project Authors (https://github.com/ateliertriay/bricolage)
  > This Font Software is licensed under the SIL Open Font License, Version 1.1.

---

## Geist — Regular (400)

- **File:** `Geist_400Regular.ttf`
- **Family / style:** Geist, Regular (static)
- **Version:** 1.800
- **Copyright:** Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)
- **Source URL (fetched from):**
  `https://raw.githubusercontent.com/vercel/geist-font/main/fonts/Geist/ttf/Geist-Regular.ttf`
- **Note on task-brief URL drift:** the brief's suggested path
  (`fonts/geist-sans/Geist-Regular.ttf`) 404s — the current `vercel/geist-font`
  layout serves static TTFs under `fonts/Geist/ttf/`. Confirmed via the GitHub
  Contents API (`/repos/vercel/geist-font/contents/fonts/Geist/ttf`).
- **Verification:** `file` → `TrueType font data`. `fontTools` → `fvar` table
  absent, `name.getDebugName(1)` = "Geist", `OS/2.usWeightClass` = 400.
- **License notice (from upstream `OFL.txt`):**
  > Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)
  > This Font Software is licensed under the SIL Open Font License, Version 1.1.

## Geist — Medium (500)

- **File:** `Geist_500Medium.ttf`
- **Family / style:** Geist Medium, Regular (static)
- **Version:** 1.800
- **Copyright:** Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)
- **Source URL (fetched from):**
  `https://raw.githubusercontent.com/vercel/geist-font/main/fonts/Geist/ttf/Geist-Medium.ttf`
- **Verification:** `file` → `TrueType font data`. `fontTools` → `fvar` table
  absent, `name.getDebugName(1)` = "Geist Medium", `OS/2.usWeightClass` = 500.
- **License notice:** same as Geist Regular above (same repo, same copyright line).

---

## JetBrains Mono — Regular (400)

- **File:** `JetBrainsMono_400Regular.ttf`
- **Family / style:** JetBrains Mono, Regular (static)
- **Version:** 2.305
- **Copyright:** Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)
- **Source URL (fetched from):**
  `https://raw.githubusercontent.com/JetBrains/JetBrainsMono/master/fonts/ttf/JetBrainsMono-Regular.ttf`
  (this URL matched the task brief exactly, no drift).
- **Verification:** `file` → `TrueType font data`. `fontTools` → `fvar` table
  absent, `name.getDebugName(1)` = "JetBrains Mono", `OS/2.usWeightClass` = 400.
- **License notice (from upstream `OFL.txt`):**
  > Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)
  > This Font Software is licensed under the SIL Open Font License, Version 1.1.

---

## Young Serif — Regular (400)

Used for the name only ("CoffeeShop.Chat", "Coffeeshop" in a headline); added
2026-12-25 with the speech-bubble cup mark.

- **File:** `YoungSerif-Regular.ttf`
- **Family / style:** Young Serif, Regular (static; the family has this one weight)
- **Version:** 3.003
- **Copyright:** Copyright 2023 The Young Serif Project Authors (https://github.com/noirblancrouge/YoungSerif)
- **Designer:** Bastien Sozeau
- **Source URL (fetched from):**
  `https://raw.githubusercontent.com/google/fonts/main/ofl/youngserif/YoungSerif-Regular.ttf`
  (106,608 bytes; SHA-256
  `42bb2602364b28569fdce5eeb6ab3d81cf8090ba81b211f1229ed69f33155523`)
- **Why this file name:** it is the font's own PostScript name. iOS finds a
  font by its internal name and Android by its file name, so only a file named
  after the PostScript name answers to one `fontFamily` string
  (`YoungSerif-Regular`) on both.
- **Verification:** `file` → `TrueType Font data`. Table list read directly:
  `fvar` absent (not variable), name 1 = "Young Serif", name 6 =
  "YoungSerif-Regular", `OS/2.usWeightClass` = 400, name 13 = the OFL 1.1 notice.
- **License notice (from the font's name table):**
  > Copyright 2023 The Young Serif Project Authors (https://github.com/noirblancrouge/YoungSerif)
  > This Font Software is licensed under the SIL Open Font License, Version 1.1.

---

## Full OFL 1.1 text

All four families ship the identical SIL OFL 1.1 legal text (only the leading
copyright line differs, reproduced per-font above). Canonical text:
https://openfontlicense.org — reserved font names are not asserted by any of
the four projects beyond the family name itself, so no renaming restriction
applies to the filenames used here (which are chosen to match the app's
`fontFamily` strings, per Android's filename-is-family-name resolution).
