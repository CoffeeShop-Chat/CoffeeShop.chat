# "All tables are full" Sign-up States (Server + Web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A visitor refused at the last sign-up step keeps their answers and sees a calm "tables are full" or "busy network" screen that retries, and people still filling in the form get an early notice.

**Architecture:** The server exposes a yes/no `full` signal and tags the per-address 429 with a code. On the web, `home.tsx` (which sends the sign-up request) keeps the payload in memory and renders a hold screen with a countdown and retry; a small polling hook drives a one-line notice on the earlier steps.

**Tech Stack:** Express, express-rate-limit, React 18, TanStack Query, Vitest (+ jsdom, `createRoot` + `act`), supertest.

**Spec:** `docs/superpowers/specs/2026-12-23-signup-full-states-design.md`

## Global Constraints

- Branch `feat/signup-full-states` in the worktree; never commit to `main`.
- Copy is fixed, verbatim from the spec's table (shorter network wording; button "Start over").
- No counts, reasons or addresses leave the server: `GET /api/signup/status` answers `{ "full": boolean }` only.
- The sign-up payload is held in React state only: never storage, never the URL, never logs.
- Automatic retries only while `document.visibilityState === 'visible'`.
- No new colours or fonts: Tailwind classes that already exist in the onboarding steps (`bg-card`, `border-border`, `text-crema-text`, `text-warn-text`, `border-warn`, `bg-accent`, `text-accent-foreground`, `font-display`, `font-mono`, `tracking-eyebrow`, `rounded-xl`, `rounded-stamp`).
- New code-split sections use `lazyWithReload`, not `React.lazy`.
- `API_VERSION` unchanged. No Android changes.
- Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## File Structure

| File | Responsibility |
|---|---|
| `server/routes.ts` (modify) | `GET /api/signup/status` next to `/api/admin/capacity`. |
| `server/security.ts` (modify) | `createUserLimiter` 429 body becomes `{ code, message }`. |
| `client/src/lib/queryClient.ts` (modify) | `ApiError.retryAfterSeconds` from the `Retry-After` header. |
| `client/src/lib/signupHold.ts` (create) | Pure helpers: `refusalKind`, `formatCountdown`, `choiceLabel`, `fetchSignupFull`. |
| `client/src/hooks/useSignupFull.ts` (create) | Poll the status every 30 s while mounted and visible. |
| `client/src/components/onboarding/TablesFullNotice.tsx` (create) | The one-line notice (uses the hook). |
| `client/src/components/onboarding/SignupHold.tsx` (create) | The hold screen (presentational + `LoginModal`). |
| `client/src/pages/home.tsx` (modify) | Hold state, countdown, retry. |
| `client/src/components/onboarding/LandingPage.tsx`, `OnboardingFlow.tsx` (modify) | Mount the notice. |

---

### Task 1: Server signal and refusal code

**Files:** `server/routes.ts`, `server/security.ts`; tests `tests/integration/signupAutoPause.test.ts`, `tests/unit/signupLimit.test.ts`.

**Interfaces — Produces:** `GET /api/signup/status` → `200 {full:boolean}`, `Cache-Control: no-store`. Per-address 429 body `{"code":"SIGNUP_NETWORK_LIMIT","message":"Too many accounts created from this IP, please try again later."}`.

- [ ] Add to `signupAutoPause.test.ts`: status is `{full:false}` with `no-store` and no cookie; `{full:true}` after `gate.hold('slow')`; back to false after release. Run: FAIL (404).
- [ ] Change the existing "answers 429 with a plain message" test in `signupLimit.test.ts` to expect `refused.body` to equal the JSON above. Run: FAIL.
- [ ] Implement: the route (`apiLimiter`, `res.set('Cache-Control','no-store').json({ full: admission.snapshot().full })`) and `message: { code: 'SIGNUP_NETWORK_LIMIT', message: '…' }` on `createUserLimiter`.
- [ ] Run both files + `npm run check`: PASS. Commit `feat(server): public sign-up status and a code on the per-address refusal`.

### Task 2: Client helpers

**Files:** `client/src/lib/queryClient.ts`, `client/src/lib/signupHold.ts`; test `tests/unit/signupHold.test.ts`.

**Interfaces — Produces:**
- `ApiError(status, message, code?, retryAfterSeconds?)`; `throwIfResNotOk` passes `Number(res.headers.get('Retry-After'))` when it is a positive integer.
- `type RefusalKind = 'full' | 'network'`; `refusalKind(error: unknown): RefusalKind | null`.
- `formatCountdown(seconds: number): string` (`42` → `0:42`, `60` → `1:00`, negatives → `0:00`).
- `choiceLabel(p: {latitude?: number|null; country?: string|null; city?: string|null}): {opt: 'a'|'b'|'c'; label: string}` → `Allow location` / `Pick a city` / `Anywhere on earth`.
- `fetchSignupFull(): Promise<boolean>` — `GET /api/signup/status`; anything but `{full:true}` is `false`; never rejects.

- [ ] Write `tests/unit/signupHold.test.ts` covering each function (incl. `fetchSignupFull` on network error, non-200 and malformed JSON → `false`). Run: FAIL.
- [ ] Implement. Run test + `npm run check`: PASS. Commit `feat(web): helpers for the sign-up hold states`.

### Task 3: Early notice

**Files:** `client/src/hooks/useSignupFull.ts`, `client/src/components/onboarding/TablesFullNotice.tsx`, `LandingPage.tsx`, `OnboardingFlow.tsx`; test `tests/unit/tablesFullNotice.test.ts` (jsdom).

**Interfaces — Produces:** `useSignupFull(intervalMs = 30000): boolean`; `<TablesFullNotice className? />` renders nothing unless full, else `<div role="status" data-testid="notice-tables-full">` with the fixed copy.

- [ ] Test (fake timers, mocked `fetchSignupFull`): hidden at first; shown after the first check answers true; hidden again after a later false; never shown when the check answers false. Run: FAIL.
- [ ] Implement hook (check at mount, then every interval; skip while hidden; re-check on `visibilitychange`; clear on unmount) and component.
- [ ] Mount: `LandingPage` directly above the 18+ row (`mb-3`); `OnboardingFlow` under the intro paragraph of the Terms and Location steps (`mt-4`).
- [ ] Run test, `tests/unit/homeAuthGate.test.ts`, `npm run check`: PASS. Commit `feat(web): early notice while tables are full`.

### Task 4: Hold screen and retry

**Files:** `client/src/components/onboarding/SignupHold.tsx`, `client/src/pages/home.tsx`; test `tests/unit/signupHoldScreen.test.ts` (jsdom).

**Interfaces — Consumes:** Task 2 helpers. **Produces:** `<SignupHold kind tries secondsLeft totalSeconds trying choice onRetry onStartOver />` with test ids `signup-hold-full`, `signup-hold-network`, `button-try-now`, `button-try-again`, `button-start-over`, `button-have-account`, `text-hold-status`.

`home.tsx` state: `hold: { kind: RefusalKind; payload; tries: number; secondsLeft: number; totalSeconds: number } | null`.
- `onError`: `refusalKind(error)` non-null → set/advance `hold` (tries +1 when the previous kind was also `full`; `secondsLeft = totalSeconds = error.retryAfterSeconds ?? 60`) and return before the existing branches. Otherwise clear `hold`, then the existing branches.
- `onSuccess`: clear `hold`.
- Effect: while `hold.kind === 'full'` and no request in flight, tick every second while visible; at 0 call `mutate(hold.payload)`.
- Render order: first attempt pending and no hold → `BrandedLoader`; `hold` → `<SignupHold trying={isPending}>`; then the existing branches.
- Start over: `setHold(null); setLandingData(null)`.

- [ ] Test with a controllable `useMutation` mock (captures options, exposes `mutate` spy and `isPending`): busy refusal → full screen with `Anywhere on earth` kept and `Trying again in 1:00`; 60 fake seconds → `mutate` called again with the same payload; second refusal → `Still full. Tried 2 times so far.`; success → `main-app`; network refusal → short wording, no countdown, `Try again` calls `mutate`; Start over → `landing-page`; hidden tab → no automatic retry. Run: FAIL.
- [ ] Implement component (markup follows the approved canvas) and the `home.tsx` changes.
- [ ] Run test + `homeAuthGate.test.ts` + `npm run check` + `npm run lint`: PASS. Commit `feat(web): keep answers and retry when sign-up is refused as full`.

### Task 5: Docs and full verification

- [ ] `docs/01_development/06_api_and_websocket.md`: add `GET /api/signup/status`; note `SIGNUP_NETWORK_LIMIT` on the sign-up row.
- [ ] `docs/05_operations/08_launch_capacity.md`: short "What a refused visitor sees" paragraph under "Automatic admission".
- [ ] `docs/01_development/02_repo_structure.md`: the four new client files.
- [ ] Design prompt: status block at the top (web implemented; Start over; shorter wording).
- [ ] `npm run check && npm run lint && npm test && npm run build`: all green. Commit `docs: sign-up hold states`.

## After the last task

Do not push, open a pull request or deploy without the founder's go-ahead.
