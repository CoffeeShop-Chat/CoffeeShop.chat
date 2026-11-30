# Invite-Gate Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface the invite gate on both first screens — web's landing page hosts the invite card until a code validates (profile form swaps in place), and mobile's welcome screen carries an INVITE ONLY signal.

**Architecture:** Web: extract `InviteStep`'s reusable middle into `InviteCard`; `LandingPage` gains a fail-closed gate check and renders the card in the form's place until validated; the code threads through `home.tsx` → `OnboardingFlow`, which skips its invite step when a code is already present. Mobile: a module-cached `requiredCached()` in `inviteApi` shared by `InviteScreen` and the welcome screen, which renders the `Eyebrow` + a note when the gate is on.

**Tech Stack:** React (wouter, shadcn/ui, Tailwind) on web; React Native + react-native-paper + Jest on mobile. No server changes.

**Spec:** `docs/superpowers/specs/2026-07-14-invite-gate-visibility-design.md`
**Base:** `main` at or after `0f23c4d` (PR #88 merged — mobile `Eyebrow` exists).

## Global Constraints

- NO server changes; NO frozen-copy changes (all InviteStep strings move verbatim; new strings listed per task are additions).
- Fail-closed everywhere: an unreadable `/api/invite/required` means the gate IS shown (web) / the signal IS shown (mobile).
- Gate OFF must be pixel-identical to today on web (form renders directly, no eyebrow) and unchanged on mobile.
- Web eyebrow idiom (copy the classes exactly): `font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text`.
- Web has no component-test infra → verification is `npm run check` + `npm run lint` + the browser walkthrough (Task 4). Mobile: Jest + `npm run lint` + `npx tsc --noEmit` (bar: 0 errors in touched files; pre-existing errors in unrelated files aren't yours).
- Commit after every task from the repo root.

---

### Task 1: Extract `InviteCard` from `InviteStep` (web)

**Files:**
- Create: `client/src/components/onboarding/InviteCard.tsx`
- Modify: `client/src/components/onboarding/InviteStep.tsx` (becomes a thin full-screen wrapper)

**Interfaces:**
- Produces: `InviteCard({ onValid }: { onValid: (code: string) => void })` — the code input + validate + error line + request-an-invitation branch (toggle, form, confirmation, rate-limit copy), self-contained state, no page chrome. `InviteStep({ onValid })` keeps its exact current signature and visual output (full-screen wrapper: min-h-screen container, header with "invite only" mono label + ThemeToggle, centered heading/subtitle, then `<InviteCard onValid={onValid} />`).

- [ ] **Step 1: Read `client/src/components/onboarding/InviteStep.tsx` in full.** It currently holds: code state + `submit()` (POST `/api/invite/validate`, network-vs-invalid error copy), and the request branch (`requesting`/`email`/`message`/`ageAttested`/`submitting`/`requestError`/`requestDone` + `submitRequest()` with 429/400/network copy). ALL of that moves into `InviteCard` unchanged — strings byte-identical, `data-testid` attributes preserved.

- [ ] **Step 2: Create `InviteCard.tsx`** — everything from the current InviteStep EXCEPT: the outer `min-h-screen` page div, the header row (`invite only` label + `ThemeToggle`), and the `<h1>You're invited</h1>` + subtitle paragraph (those stay in the wrapper; the card starts at the code `<Input>`). Root element: `<div className="flex flex-col gap-4">…</div>`. Keep imports minimal (Button, Input, Textarea, Checkbox, icons — no ThemeToggle).

- [ ] **Step 3: Rewrite `InviteStep.tsx`** as the wrapper:

```tsx
import { InviteCard } from './InviteCard';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

export function InviteStep({ onValid }: { onValid: (code: string) => void }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex h-screen w-full max-w-md flex-col px-5 pb-8">
        <header className="flex items-center justify-between pt-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">invite only</div>
          <ThemeToggle />
        </header>
        <div className="flex flex-1 flex-col justify-center gap-4">
          <h1 className="font-display text-2xl font-medium">You're invited</h1>
          <p className="text-sm text-muted-foreground">
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </p>
          <InviteCard onValid={onValid} />
        </div>
      </div>
    </div>
  );
}
```

(Verify against the CURRENT file — if its wrapper markup differs from this sketch, the current markup wins; only the extraction boundary is prescribed.)

- [ ] **Step 4: Verify + commit**

Run: `npm run check && npm run lint` → clean.

```bash
git add client/src/components/onboarding/InviteCard.tsx client/src/components/onboarding/InviteStep.tsx
git commit -m "refactor(web): extract InviteCard from InviteStep (no behavior change)"
```

---

### Task 2: Landing-page gate + eyebrow + OnboardingFlow skip (web)

**Files:**
- Modify: `client/src/components/onboarding/LandingPage.tsx` (gate check, eyebrow, card-or-form)
- Modify: `client/src/pages/home.tsx` (thread `inviteCode` through `landingData`)
- Modify: `client/src/components/onboarding/OnboardingFlow.tsx` (`initialData.inviteCode` skips the invite step)

**Interfaces:**
- Consumes: `InviteCard` (Task 1).
- Produces: `LandingPage({ onStartBrewing })` unchanged signature; its `onStartBrewing` payload gains `inviteCode?: string`. `OnboardingFlowProps.initialData` gains `inviteCode?: string`.

- [ ] **Step 1: `LandingPage.tsx` — gate state + render split**

Add state + fail-closed check (mirror OnboardingFlow's exact posture):

```tsx
  const [gateRequired, setGateRequired] = useState<boolean | null>(null);
  const [validatedCode, setValidatedCode] = useState<string | null>(null);

  useEffect(() => {
    // Fail CLOSED: treat the gate as required unless the server explicitly says off.
    fetch('/api/invite/required', { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => setGateRequired(d?.required !== false))
      .catch(() => setGateRequired(true));
  }, []);
```

Eyebrow: in the brand block, directly under the existing `—— anonymous café ——` line (~line 118), add (gate-on only):

```tsx
          {gateRequired === true && (
            <div className="mt-1 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
              invite only
            </div>
          )}
```

Form area: find where the profile form begins (the "01 · your handle" section) and wrap the ENTIRE form-through-CTA block in the split:

```tsx
        {gateRequired === null ? (
          <div className="mt-10 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : gateRequired && !validatedCode ? (
          <div className="mt-8">
            <p className="text-sm text-muted-foreground">
              CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
            </p>
            <div className="mt-4">
              <InviteCard onValid={setValidatedCode} />
            </div>
          </div>
        ) : (
          <>
            {/* …existing form sections, byte-identical… */}
          </>
        )}
```

(Import `InviteCard` and `Loader2`; read the file first — the form block's exact boundaries govern. The subtitle line above is an existing frozen string reused, not new copy.)

`onStartBrewing` payload: where the CTA calls `onStartBrewing({...})`, add `inviteCode: validatedCode ?? undefined`. Extend `LandingPageProps`' callback type with `inviteCode?: string`.

- [ ] **Step 2: `home.tsx` — thread the code**

`landingData` state type + `handleLandingComplete` param gain `inviteCode?: string` (read lines ~26-95; the shape is spelled out inline twice). `handleOnboardingComplete`'s mutation call already sends `inviteCode: additionalData.inviteCode` from the flow — keep that as-is, but ALSO make the flow receive the landing code: pass it via `initialData={landingData}` (it rides along automatically once in the type) and in `OnboardingFlow` (Step 3) prefer `initialData.inviteCode` as the initial `inviteCode` state.

- [ ] **Step 3: `OnboardingFlow.tsx` — skip when pre-validated**

`OnboardingFlowProps.initialData` gains `inviteCode?: string`. Initial state: `const [inviteCode, setInviteCode] = useState<string>(initialData.inviteCode ?? '');`. The fail-closed effect skips the step when a code already exists:

```tsx
  useEffect(() => {
    if (initialData.inviteCode) {
      return; // validated on the landing page — start at terms
    }
    fetch('/api/invite/required', { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => { if (d?.required !== false) setStep('invite'); })
      .catch(() => { setStep('invite'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
```

(Keep the existing comment block about fail-closed; extend it with one line noting the landing-page pre-validation skip.)

- [ ] **Step 4: Verify + commit**

Run: `npm run check && npm run lint` → clean.

```bash
git add client/src/components/onboarding/LandingPage.tsx client/src/pages/home.tsx client/src/components/onboarding/OnboardingFlow.tsx
git commit -m "feat(web): invite gate on the landing page (card until validated; flow skips its invite step)"
```

---

### Task 3: Mobile — cached gate check + welcome-screen signal (TDD)

**Files:**
- Modify: `mobile/src/services/inviteApi.ts` (add `requiredCached`)
- Modify: `mobile/src/screens/auth/InviteScreen.tsx` (line ~37: switch `inviteApi.required()` → `inviteApi.requiredCached()`)
- Modify: `mobile/src/screens/auth/OnboardingScreen.tsx` (eyebrow + note)
- Test: `mobile/src/services/inviteApi.test.ts` (extend)

**Interfaces:**
- Consumes: `Eyebrow` from `mobile/src/components/ui/Eyebrow.tsx`; `useAppTheme`.
- Produces: `inviteApi.requiredCached(): Promise<boolean>` — same semantics as `required()`, but one shared in-flight/settled promise per app run.

- [ ] **Step 1: Write the failing tests** — append to `mobile/src/services/inviteApi.test.ts`:

```ts
describe('inviteApi.requiredCached', () => {
  it('fetches once and reuses the settled result', async () => {
    mockGet.mockResolvedValue({required: true});
    expect(await inviteApi.requiredCached()).toBe(true);
    expect(await inviteApi.requiredCached()).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
  it('fails closed like required()', async () => {
    mockGet.mockRejectedValue(new Error('down'));
    // NOTE: cache is module-level — this test must run against a fresh module.
    jest.resetModules();
    const fresh = require('./inviteApi');
    expect(await fresh.inviteApi.requiredCached()).toBe(true);
  });
});
```

(If `jest.resetModules()` + `require` fights the mock setup, restructure both new tests into an `isolateModules` block — the assertion targets are what matter: single fetch, fail-closed.)

- [ ] **Step 2: RED** — `npm test -- inviteApi` (from `mobile/`) → FAIL (`requiredCached` undefined).

- [ ] **Step 3: Implement** — in `inviteApi.ts`:

```ts
let requiredPromise: Promise<boolean> | null = null;

/**
 * Cached variant of required(): one fetch per app run, shared by the welcome
 * screen's INVITE ONLY signal and InviteScreen's gate check. Same fail-closed
 * semantics; the enforcement point (account creation) re-checks server-side.
 */
async function requiredCached(): Promise<boolean> {
  if (!requiredPromise) {
    requiredPromise = required();
  }
  return requiredPromise;
}
```

Export via the `inviteApi` object. Switch `InviteScreen`'s mount effect to `inviteApi.requiredCached()`.

- [ ] **Step 4: Welcome-screen signal** — in `OnboardingScreen.tsx`:

```tsx
  const [gateOn, setGateOn] = useState(false);
  useEffect(() => {
    let cancelled = false;
    inviteApi.requiredCached().then(required => {
      if (!cancelled) {
        setGateOn(required);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
```

Render: `{gateOn && <Eyebrow style={styles.inviteEyebrow}>invite only</Eyebrow>}` directly above the title `<Text>`; and under the Quick Start section's existing helper text:

```tsx
          {gateOn && (
            <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
              The beta is invitation-only — you'll enter your code next, or you can request one.
            </Text>
          )}
```

Style: `inviteEyebrow: {textAlign: 'center', marginBottom: 4}` (match the header block's centering — read the file). Imports: `useEffect`, `inviteApi`, `Eyebrow`.

- [ ] **Step 5: GREEN + static** — `npm test -- inviteApi` → PASS (10 tests); `npm run lint && npx tsc --noEmit` → 0 errors in touched files.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/services/inviteApi.ts mobile/src/services/inviteApi.test.ts mobile/src/screens/auth/InviteScreen.tsx mobile/src/screens/auth/OnboardingScreen.tsx
git commit -m "feat(mobile): INVITE ONLY signal on the welcome screen (shared cached gate check)"
```

---

### Task 4: Browser + emulator walkthroughs, docs

**Files:**
- Modify: `docs/01_development/05_mobile_app.md` (welcome signal line), `CLAUDE.md` (mobile section: requiredCached + signal; web section if flows are described), the web-flow description found via `grep -rln "landing" docs/01_development/ docs/08_security/ | head` (update landing→invite order to "gate on the landing page"), `docs/00_overview/04_roadmap.md` (gate-order inconsistency resolved note), `mobile/README.md` (on-device checklist: welcome signal check)

- [ ] **Step 1: Web walkthrough** (dev server: `INVITE_GATE_ENABLED=true npm run dev` from repo root, port from `.env`; mint a code via `scripts/mintInviteCodes.ts`). Verify in a fresh browser session: eyebrow visible in the header; card (not form) below the marketing block; bad code → inline error; request form → confirmation; valid code → profile form appears in place; complete signup — the flow must go straight to Terms (invite step NOT shown again); DB has the user with the code claimed. Then gate OFF (`INVITE_GATE_ENABLED` unset): form renders directly, no eyebrow, no card.
- [ ] **Step 2: Mobile emulator** (flip `mobile/src/config/devServer.ts` USE_PRODUCTION_SERVER=false; same dev server): welcome shows eyebrow + note (gate on); Start Brewing → Invite unchanged; ONE network fetch for the gate across both screens (assert via server log lines for `/api/invite/required` — expect a single hit). Gate off relaunch: no signal. REVERT the flip.
- [ ] **Step 3: Docs edits** (surgical, claims must match shipped behavior), then full verification: from `mobile/`: `npm test && npm run lint && npx tsc --noEmit` (nothing new); repo root: `npm test` (512+ green) + `npm run check && npm run lint`.
- [ ] **Step 4: Commit**

```bash
git add docs/ CLAUDE.md mobile/README.md
git commit -m "docs: invite-gate visibility (landing-page gate, welcome signal)"
```
