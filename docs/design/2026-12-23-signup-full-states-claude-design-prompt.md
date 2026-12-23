# Claude Design Prompt — "All tables are full" during sign-up (web + mobile)

> Hand this to **Claude Design**. Engineering (Claude Code) owns the behaviour and will build
> it after the design is back; this prompt requests **only the visual design** of three small
> states inside the existing sign-up flow. It continues the existing Café Quotidien export and
> the already-implemented onboarding screens on web and mobile.
>
> **Status (2026-12-23):** designed and approved; **web implemented** (spec:
> `docs/superpowers/specs/2026-12-23-signup-full-states-design.md`). Two wording decisions
> were taken after the design review and differ from the copy below: the Cancel button on
> these screens reads **Start over**, and the network-limit screen uses the shorter text
> ("Your network is full for this hour" / "This network address has reached this hour's
> limit. Your details are kept. Switch between Wi-Fi and mobile data, or come back within
> the hour."). **Android implemented** as well (same wording; no "Start over" there, since
> the screen has no Cancel). One primitive changed for contrast: `WarnCallout` takes an
> optional `textColor`, used to set the network-limit body in `onSurface`. Not yet seen on a
> device.

---

## Why this exists

When the server is at its limit of active people, it stops admitting new accounts. Today a
visitor finds that out in the worst possible place: **after** choosing a name and interests,
accepting the Terms and picking a location, the last button answers with a red error.

A load simulation on 23 December 2026 (2,000 visitors arriving within a minute) showed how
common this is: with 100 places, **1,184 people completed the whole form and were refused at
the final step**; with 500 places, 1,500 were. Only people who arrive after the last place is
taken see the existing "All tables are full" page.

Nothing about the limit changes. The design goal is that being turned away feels like a full
café — "we kept your seat request, we'll try again in a moment" — and not like a broken form.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design — do not
restyle or redesign anything that already exists, and do not introduce any new theme, tokens,
fonts or components beyond what the system already provides.**

### Source of truth (continue from this exact export)
`/path/to/CoffeeShop_from_claude_design_20260530_v2`

- Design language: **"Café Quotidien"** — warm paper tones, deep espresso ink, a single
  terracotta "crema" accent, stamped generative avatars, first-class light **and** dark mode.
- Web: reuse the existing primitives and tokens exactly — `cs-btn primary|ghost|secondary`,
  `cs-stamp`, `cs-tag`, `cs-body`, `h-display`, `eyebrow`, `mono`, the toast primitive, and the
  CSS variables in `tokens.css` / `tokens-extra.css`. The onboarding steps already carry a mono
  eyebrow such as `step 02 / 02`.
- Mobile: follow the binding token sheet `docs/design/2026-07-11-mobile-auth-tokens.md` and the
  implemented onboarding screens (brief: `docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md`).
  Reuse the existing `Eyebrow` and `WarnCallout` primitives; `WarnCallout` is already the
  treatment for rate-limit hints.
- **Do not** add colours, radii, shadows or tokens. **Do not** modify existing screens beyond
  the three states below.

### The engineering reality you're designing within (read carefully)

- Sign-up is a short flow. **Web:** profile (name, interests, 18+ box) → `step 01 / 02` Terms →
  `step 02 / 02` Location, whose button creates the account. **Mobile:** Welcome → Invite (only
  when the server requires one) → Profile → Terms → Location, whose button creates the account.
- The server can refuse that final request in two ways that are **not** the visitor's fault:
  1. **Full** — every place is taken. The server says to try again in 60 seconds. A place frees
     when someone leaves, typically within a couple of minutes. Trying again is free and safe.
  2. **Network limit** — too many sign-ups came from the visitor's network address this hour.
     This is common on mobile data, where a carrier puts many people behind one address. It
     clears within the hour; a different connection (Wi-Fi instead of mobile data, or the
     reverse) usually works at once.
- Everything the visitor entered is still in memory when either refusal arrives. **Nothing is
  lost and nothing needs re-typing.**
- There is **no queue and no held place.** Do not show a position in line, a number of people
  ahead, or a guaranteed time. The honest promise is only "we will try again".
- Today both refusals appear as a generic error: on web a destructive toast titled "Failed to
  create profile"; on mobile a system alert titled "Error".
- The server can also tell the app, at any moment, whether it is currently full (yes/no only,
  never a count).

### STAY ON LINE — design ONLY these three states, each for web and mobile, light and dark

**1. "Full" at the final step** — replaces the generic error when the last button is refused
because every place is taken. It appears in place of, or directly over, the final step's
action area; the rest of the step stays as it is.

- Sub-states: `waiting` (a visible countdown from 60 seconds to the next automatic try),
  `trying` (the automatic or manual try is in flight), `still full` (the try was refused again;
  the countdown restarts, and the screen says how many tries so far), and leaving the state
  (the account was created — the normal welcome follows; nothing to design).
- Controls: a primary **"Try now"** (available during `waiting`, busy during `trying`) and a
  quiet secondary **"I already have an account"** leading to the existing login.
- Make it unmistakable that their details are kept.
- Copy (fixed; keep the café voice of the existing page):
  - Eyebrow: `tables full`
  - Heading: **All tables are full**
  - Body: *We've kept your details. A seat usually opens within a couple of minutes, and
    we'll try again for you.*
  - Countdown label: `Trying again in 0:42`
  - In flight: `Looking for a seat…`
  - Still full: `Still full. Tried 3 times so far.`

**2. "Network limit" at the final step** — replaces the generic error when the refusal is the
per-network limit. No countdown: the wait can be up to an hour, so the screen offers the two
things that actually help.

- Copy (fixed):
  - Eyebrow: `busy network`
  - Heading: **Too many people joining from your network**
  - Body: *Many phones can share one network address, and that address has reached this
    hour's limit. Your details are kept. Switch between Wi-Fi and mobile data and try again,
    or come back within the hour.*
  - Controls: primary **"Try again"**, secondary **"I already have an account"**.
- On mobile this is a natural use of the existing `WarnCallout`; say whether the callout alone
  is enough or whether it deserves the same treatment as state 1.

**3. Early notice inside the flow** — a compact, non-blocking notice shown on the profile,
Terms and Location steps when the server reports that it is full **while the visitor is still
filling things in**. It must not stop them: finishing the form is still worthwhile, because
state 1 then takes over and seats them when a place opens.

- Copy (fixed): *All tables are full right now. Carry on — we'll seat you as soon as one
  opens.*
- It disappears by itself when the server is no longer full.
- Show where it sits on each of the three steps without pushing the primary button off the
  first screenful on a small phone (~360 px wide) or crowding the web card.

### Explicitly OUT OF SCOPE — do NOT design these

- The standalone **"All tables are full" page** shown to visitors who arrive after the limit is
  reached (`waiting.html`). It is served by the proxy even when the app itself is overloaded,
  so it must stay a single self-contained file. Leave it as it is.
- Any queue, waiting list, position indicator, "notify me" form or email capture.
- The profile, Terms and Location steps themselves, the invite step, the username-taken
  dialog, and the invite-refused messages. Leave a flagged comment if something there seems to
  clash with the new states; do not redesign it.
- Admin-panel screens for capacity or pauses.
- New illustrations, animations beyond the system's existing busy/spinner treatment, or sound.

### Data / states contract (use these real values — don't invent fields)

| State | Trigger | Data available to show |
| --- | --- | --- |
| 1 `waiting` | final request refused as full | seconds until the next try (starts at 60), number of tries so far (1, 2, 3…) |
| 1 `trying` | countdown reached 0, or "Try now" pressed | — |
| 1 `still full` | the try was refused as full again | number of tries so far; countdown restarts at 60 |
| 2 | final request refused by the network limit | nothing else: no countdown, no count |
| 3 | the server reports "full" while the visitor is on an earlier step | nothing else: yes/no only |

- The visitor is anonymous at this point: there is no username to greet beyond the handle they
  chose, and no avatar yet.
- State 1 can turn into state 2 (a try comes back as the network limit) and the reverse; show
  that they read as one family.
- All copy above is fixed. Match the existing typography of the onboarding steps.

### Deliverables

- **Web**, light + dark: the Location step (`step 02 / 02`) showing state 1 in `waiting`,
  `trying` and `still full`; the same step showing state 2; and the profile, Terms and Location
  steps each showing state 3. Desktop card width and a ~390 px mobile-web width.
- **Mobile (Android-first)**, light + dark: the Location screen showing state 1 in `waiting`,
  `trying` and `still full`; the same screen showing state 2; and the Profile, Terms and
  Location screens each showing state 3, at ~360 px width.
- A short note on any place the fixed copy does not fit, with a proposed shorter wording.
- A token note in the style of `docs/design/2026-07-11-mobile-auth-tokens.md` covering only
  what these three states use, confirming that no new token was introduced.
