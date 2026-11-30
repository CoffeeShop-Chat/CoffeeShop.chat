# Invite-Gate Visibility (Landing-Page Gate + First-Screen Signal) — Design Spec

**Date:** 2026-07-14
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Builds on:** the invite gate (web `InviteStep`, mobile `InviteScreen`) and the Café Quotidien
theme (PR #88 — **merging PR #88 is a prerequisite**: the mobile change uses its `Eyebrow`
primitive. The work branches from `main` after that merge.)

---

## 1. Goal & Context

Founder observation (2026-07-14): neither app tells a visitor the beta is invite-only until
AFTER they engage. Severity differs by platform:

- **Web (real problem):** the landing page (`client/src/pages/home.tsx`) collects the FULL
  profile (handle, age, gender, interests, 18+ attestation) and only then mounts
  `OnboardingFlow`, whose first step is the invite gate. A code-less visitor invests all that
  effort and hits a wall.
- **Mobile (mild):** flow order is already correct (`Onboarding → Invite → Landing → …`), but
  the welcome screen carries no signal — the gate is a surprise one tap later.

This also leaves web and mobile inconsistent: mobile gates BEFORE profile-building, web AFTER.

### Success criteria
- Web, gate ON: the landing page shows the marketing header + an **invite card** (code entry +
  request-an-invitation branch) where the profile form normally sits; a validated code swaps
  the card for the profile form in place; the validated code rides through signup and
  `OnboardingFlow` skips its invite step. Gate OFF: pixel-identical to today.
- Web, gate ON: the marketing header carries a mono `INVITE ONLY` eyebrow.
- Mobile, gate ON: the welcome screen shows the `Eyebrow` "INVITE ONLY" above the title and a
  one-line note under Quick Start; gate OFF: no signal (unchanged screen).
- No frozen copy changes; server-side enforcement untouched (the gate check in
  `POST /api/users/anonymous` remains the source of truth).

### Founder decisions (recorded)
- Web shape: **invite card replaces the profile form** on the landing page until a code
  validates (not a separate pre-page, not a modal, not code entry mixed into the form).
- Mobile: **signal only** — no flow change; the existing Invite screen stays the enforcement
  point.
- The `OnboardingFlow` invite step is KEPT as fail-closed fallback, skipped when a validated
  code arrives via `initialData`.

### Out of scope (YAGNI)
- Code entry on the mobile welcome screen.
- Any change to the request-invitation endpoint/flow, Terms, or Location steps.
- SEO/marketing copy rework beyond the eyebrow + one sub-line.

---

## 2. Architecture

### Web (`client/src`)

1. **Extract the invite card.** `components/onboarding/InviteStep.tsx` currently renders a
   full-screen page (own header/ThemeToggle + centered card). Extract the reusable middle into
   `components/onboarding/InviteCard.tsx`: code input + validate (`POST /api/invite/validate`),
   error line, "Don't have a code? Request an invitation" branch (email/message/18+ →
   `POST /api/invite/request`, generic confirmation, 429 copy) — all existing frozen strings
   verbatim. `InviteStep` becomes a thin full-screen wrapper around `InviteCard` (unchanged
   behavior for any flow that still reaches it).
2. **Landing page gate** (`pages/home.tsx` + the landing form component it renders):
   - On mount, fetch `GET /api/invite/required` with the same fail-closed posture as
     `OnboardingFlow` (error ⇒ required). State: `gateRequired: boolean | null` (null =
     checking), `validatedCode: string | null`.
   - Render: marketing header always; below it, while `gateRequired === null` a small loader;
     if `gateRequired && !validatedCode` → `<InviteCard onValid={setValidatedCode} />`;
     otherwise the profile form exactly as today.
   - `INVITE ONLY` eyebrow in the marketing header when `gateRequired === true` (mono
     uppercase, `text-crema-text`, matching the site's existing eyebrow classes).
   - The landing submit threads `inviteCode: validatedCode ?? undefined` into `landingData`.
3. **`OnboardingFlow` skip:** it already receives `initialData`; when
   `initialData.inviteCode` is present, skip the `'invite'` step (start at `'terms'`). Its
   existing fail-closed check stays for the no-code path (belt and braces).

### Mobile (`mobile/src`)

4. **Shared gate-status helper** (`services/inviteApi.ts`): add a module-level cached wrapper
   `requiredCached(): Promise<boolean>` — one in-flight/settled promise reused by both the
   welcome screen and `InviteScreen` (which currently calls `required()` on mount; switch it
   to the cached variant). Fail-closed semantics unchanged. Cache resets only on app restart
   (acceptable: the flag flips rarely, and the enforcement point re-checks server-side at
   creation).
5. **Welcome screen signal** (`screens/auth/OnboardingScreen.tsx`): on mount call
   `requiredCached()`; when true render `<Eyebrow>invite only</Eyebrow>` above the title and a
   `bodySmall` note under the Quick Start section:
   "The beta is invitation-only — you'll enter your code next, or you can request one."
   When false or while unresolved: render nothing extra (no loader; the signal appears when
   known — the welcome screen must not block on network).

## 3. Error handling

- Web `required` fetch failure ⇒ gate shown (fail-closed, matches `OnboardingFlow`).
- Mobile welcome: `requiredCached()` failure ⇒ resolves true (inherited fail-closed) ⇒ signal
  shows — honest during the beta; never blocks rendering.
- InviteCard keeps all existing error states (invalid code inline, 400/network inline,
  rate-limit boxed) — they move, not change.

## 4. Testing

- **Web integration** (Vitest+supertest covers the endpoints already): no server changes → no
  new server tests. Client has no component-test infra → verification is typecheck + lint +
  the browser walkthrough: gate ON (landing shows eyebrow + card; bad code inline error;
  request form → confirmation; valid code → profile form appears in place → full signup
  completing WITHOUT the flow's invite step re-appearing); gate OFF (form renders directly,
  no eyebrow).
- **Mobile Jest**: `requiredCached()` unit tests (caches across calls; fail-closed);
  component check that OnboardingScreen renders the eyebrow when the gate resolves true and
  not when false (react-test-renderer pattern from `primitives.test.tsx`).
- **Mobile emulator**: welcome screen with gate on (signal visible) and gate off via local
  server (signal absent); tap-through to Invite unchanged.

## 5. Documentation touchpoints

- `docs/01_development/05_mobile_app.md` + `CLAUDE.md` mobile section: welcome-screen signal.
- KB flow description for web onboarding (wherever the landing→invite order is documented —
  locate via grep; likely `docs/01_development/` overview and `docs/08_security/` invite-gate
  notes): update to "gate on the landing page".
- Roadmap: note the web/mobile gate-order inconsistency as resolved.
