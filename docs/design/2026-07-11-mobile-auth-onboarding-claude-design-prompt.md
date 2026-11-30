# Claude Design Prompt — Mobile Auth & Onboarding (Café Quotidien)

> **Status: Implemented (2026-07-11).** Engineering shipped this restyle across all five
> screens — see the binding token sheet `docs/design/2026-07-11-mobile-auth-tokens.md` and
> the implementation spec `docs/superpowers/specs/2026-07-11-mobile-cafe-quotidien-theme-design.md`.
> This prompt is preserved as the original design brief. A founder side-by-side against the
> canvas is still pending, with two flagged judgment items open for review: the Terms
> screen's bottom fade uses `surfaceVariant` (not `background`); Landing mixes `Eyebrow` and
> plain section headers.

## Context
GeoWhisper's mobile app (React Native, Android-first) currently renders its
auth/onboarding flow with unstyled `react-native-paper` defaults — default
Material colors, generic copy boxes, no relationship to the web app at all.
The web app already lives in the "Café Quotidien" design system: warm paper
background, deep espresso ink, a single terracotta "crema" accent, stamp
chips, mono eyebrows (e.g. `invite only`), and display-serif headings. Engineering
has fully built and wired every screen and state below — this prompt requests
**final visuals only**, so the mobile flow reads as the same product as the
web app instead of a stock Material form.

## Scope — exactly five screens, mobile only. Nothing else.

### 1. Onboarding (welcome)
The very first screen. App name/wordmark, a one-line pitch, and a single
primary CTA ("Start Brewing Connections") that begins signup. A secondary "have an
account?" path (log in / magic link) sits below it, visually subordinate to
the primary CTA.

### 2. Invite
The closed-beta gate — first real step of signup. States to design:
- **Gate-checking loader** — brief full-screen spinner while the app asks the
  server whether the invite gate is even on.
- **Code entry** — a single code field + Continue button.
- **Code error** — inline error under the field when a code is rejected.
- **Request-an-invitation form** — collapsed by default behind a text link;
  expands to email + optional message + an 18+ checkbox + submit.
- **Request confirmation** — replaces the form with a one-line thank-you.
- **Rate-limit error** — a distinct inline error state on the request form.

### 3. Landing (profile form)
Handle (generated, editable, regenerate action), optional demographics (age
range, gender as segmented choices), an optional "looking for" short-text
field with a character counter, an interest picker (chip grid, 2–5 selections,
live count), and the 18+ attestation checkbox gating the CTA.

### 4. Terms
A scrollable legal document inside the flow, not a separate destination.
States to design:
- **Loading** — brief spinner while the live document fetches.
- **Live document** — full markdown-rendered Terms of Service inside a
  scroll frame.
- **Summary-fallback-with-notice** — if the live fetch fails, a shorter
  built-in summary renders instead, with a visible italic notice that this is
  a fallback and where to find the full current Terms.

Below the document: an "I accept" checkbox, a fixed footer legal line (frozen
copy, below), and Accept/Decline actions.

### 5. Location
Final step before account creation. A short prompt, then a location-method
selector (GPS / pick a city / stay anywhere), and a single CTA. States to
design:
- **Permission denied (native OS alert — not restylable)** — as shipped,
  a refused location permission surfaces as a **native `Alert.alert` OS
  modal** titled "Permission Denied" with the body "Location permission is
  required to use GPS. Please enable it in settings." Being an OS dialog, it
  cannot be styled with react-native-paper or StyleSheet — there is **no
  existing inline element to restyle** for this state. Optionally, you may
  propose an inline post-denial hint on the selector (e.g. steering the user
  toward the city picker or the no-location option); if you do, mark it
  clearly as a **NEW element engineering would need to build** — do not
  design it as if it already exists.
- **GPS loading** — the GPS option mid-request (button shows a loading
  state; the rest of the selector stays interactive).
- **City picker open** — the country/city picker expanded, showing the
  drill-down (country list → city list) and the current selection.

## Per-screen states summary (for quick reference)
| Screen | States |
|---|---|
| Onboarding | single state (welcome) |
| Invite | gate-checking loader · code entry · code error · request form · request confirmation · rate-limit error |
| Landing | single state (all fields visible; CTA disabled until 2+ interests and 18+ confirmed) |
| Terms | loading · live document · summary-fallback-with-notice |
| Location | default selector · GPS loading · city picker open · (permission denied = native OS alert, not restylable; inline hint only as an optional NEW element) |

## Hard constraints (verbatim)
- **Implementable with react-native-paper components + StyleSheet — no new
  native dependencies.** Every control (`Button`, `TextInput`, `Checkbox`,
  `Surface`, `Chip`, `RadioButton`, `List.Accordion`, `SegmentedButtons`,
  `ActivityIndicator`) must map onto the existing `react-native-paper`
  component set; deliver as theme overrides + per-screen `StyleSheet`, not new
  packages or custom native views.
- **ALL user-facing copy is frozen — these strings are a contract with the
  server and the web app.** Style and lay them out; do not rewrite, shorten,
  or rephrase them. The frozen strings are listed below.
- **Dark + light themes** — every screen and every listed state, both themes.
- **Android-first — minimum touch target 48dp** for every tappable control
  (buttons, checkboxes, chips, radio items, accordion rows).

## Frozen copy (quote exactly — do not paraphrase)

**The six invite-screen strings:**
1. "You're invited"
2. "CoffeeShop is invite-only during the beta. Enter the code you were given to continue."
3. "That invite code is not valid. Check it and try again."
4. "Don't have a code? Request an invitation"
5. "Too many requests from your connection. Please try again later."
6. "Thanks — if your request is approved you'll receive an invitation by email."

**The Terms footer:**
> "By continuing you confirm you are 18+ and accept our Terms, Privacy Policy, and Child Safety Policy."

**The Location prompt:**
> "How close do you want strangers?"

These strings are shared verbatim across the mobile app, the web app
(`client/src/components/onboarding/InviteStep.tsx`), server-side email
templates, and integration tests — do not treat any of them as placeholder
copy to improve.

## Explicitly out of scope
- Any screen after account creation (home, discovery, chat, duels, profile,
  etc.).
- The web onboarding flow itself (already shipped in Café Quotidien) — use it
  only as the style reference.
- Rewriting, shortening, or re-flowing any of the frozen copy above.
- New iconography systems, illustration, or animation beyond what
  `react-native-paper` + simple transitions already support.
- Changing which fields are optional vs. required, validation rules, or the
  2–5 interest bound — behavior is engineering's, not design's, to change.

## Deliverable ask
1. Screen designs for all five screens above, covering every listed state,
   in **both light and dark**, at a representative Android phone width
   (~390 px).
2. A reusable **token sheet** (colors / type / spacing) expressed as
   `react-native-paper` theme overrides — i.e. values engineering can drop
   into a `PaperProvider` `theme={{ colors: {...}, fonts: {...} }}` object —
   plus a short list of per-screen `StyleSheet` deltas (spacing, radii) for
   anything a theme override can't reach. Mirror the web system's existing
   token names/roles where they exist (`background`/paper, `foreground`/ink,
   `primary`/crema-terracotta, `muted-foreground`, `error`, `accent`) so the
   mapping back to Café Quotidien is traceable at a glance.
3. A short note on any judgment calls (e.g. how the city-picker
   accordion should look, how the rate-limit error should be visually
   distinguished from the plain code error) so engineering can confirm before
   the export is used.
