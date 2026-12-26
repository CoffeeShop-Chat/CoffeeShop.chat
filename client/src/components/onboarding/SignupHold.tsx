import { useState } from 'react';
import { Check, Loader2, Wifi } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LoginModal } from '@/components/auth/LoginModal';
import { formatCountdown, type LocationChoice, type RefusalKind } from '@/lib/signupHold';
import { LocalRings, CityGlobe, Constellation } from './LocationGlyphs';
import { LOCATION_PRIVACY_LINE } from '@/lib/locationCopy';

const GLYPHS = { a: LocalRings, b: CityGlobe, c: Constellation } as const;

interface SignupHoldProps {
  kind: RefusalKind;
  /** Sign-up attempts refused so far, this one included. */
  tries: number;
  secondsLeft: number;
  totalSeconds: number;
  /** A retry is in flight. */
  trying: boolean;
  choice: LocationChoice;
  onRetry: () => void;
  onStartOver: () => void;
}

/**
 * Shown in place of the Location step when the last request was refused for a
 * reason that is not the visitor's fault: every place is taken ("full"), or
 * their network address is at this hour's limit ("network"). Their answers
 * are kept by the page that renders this; nothing here asks for them again.
 * Design: docs/design/2026-12-23-signup-full-states-claude-design-prompt.md.
 */
export function SignupHold({
  kind, tries, secondsLeft, totalSeconds, trying, choice, onRetry, onStartOver,
}: SignupHoldProps) {
  const [showLogin, setShowLogin] = useState(false);
  const Glyph = GLYPHS[choice.opt];
  const elapsed = totalSeconds > 0 ? Math.min(100, Math.max(0, (1 - secondsLeft / totalSeconds) * 100)) : 0;

  const primary = (label: string, testId: string) => (
    <Button
      onClick={onRetry}
      disabled={trying}
      aria-busy={trying}
      className="mt-[18px] flex h-auto w-full items-center justify-center gap-2.5 rounded-md bg-primary py-3.5 text-primary-foreground hover:bg-crema-deep"
      data-testid={testId}
    >
      {trying && <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden="true" />}
      <span className="font-display text-xl">{label}</span>
    </Button>
  );

  const haveAccount = (
    <button
      type="button"
      onClick={() => setShowLogin(true)}
      className="mt-1.5 min-h-[44px] w-full text-sm font-medium text-crema-text underline underline-offset-4"
      data-testid="button-have-account"
    >
      I already have an account
    </button>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-8">
        <header className="flex items-center justify-between pt-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">step 02 / 02</div>
          <ThemeToggle />
        </header>

        <div className="mt-5">
          <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— set your range ——</div>
          <h1 className="mt-2 font-display text-[42px] leading-[0.95]">How close do you want strangers?</h1>
          <p className="mt-2.5 text-[15px] text-muted-foreground">
            You can change this anytime in <span className="font-mono text-[13px]">Profile · Privacy</span>.
          </p>
        </div>

        {/* The visitor's choice, collapsed: proof that nothing was lost. */}
        <div
          className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-3"
          data-testid="row-choice-kept"
        >
          <div className="grid h-11 w-11 flex-none place-items-center rounded-lg border border-border text-primary">
            <Glyph className="h-[22px] w-[22px]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">opt · {choice.opt}</div>
            <div className="font-display text-xl leading-tight text-foreground">{choice.label}</div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-stamp border border-border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground">
            <Check className="h-[11px] w-[11px]" aria-hidden="true" /> kept
          </span>
        </div>

        {kind === 'full' ? (
          <section
            className="mt-3 flex flex-col rounded-xl border border-border bg-card p-5"
            data-testid="signup-hold-full"
          >
            <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">tables full</div>
            <h2 className="mt-2 font-display text-3xl leading-[1.05] tracking-[-0.01em]">All tables are full</h2>
            <p className="mt-2.5 text-[15px] leading-normal text-muted-foreground">
              We&apos;ve kept your details. A seat usually opens within a couple of minutes, and we&apos;ll try again for you.
            </p>

            <div className="mt-[18px]" data-testid="text-hold-status">
              {/* Announced once per change; the ticking countdown is a timer, which is not announced each second. */}
              <div role="status">
                {trying ? (
                  <span className="flex items-center gap-2 font-mono text-[12.5px] tracking-[0.04em]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Looking for a seat…
                  </span>
                ) : tries > 1 ? (
                  <span className="block text-sm font-medium">Still full. Tried {tries} times so far.</span>
                ) : null}
              </div>
              {!trying && (
                <div role="timer" className={`font-mono text-[12.5px] tracking-[0.04em] ${tries > 1 ? 'mt-1.5' : ''}`}>
                  Trying again in {formatCountdown(secondsLeft)}
                </div>
              )}
              <div className="mt-2 h-1 overflow-hidden rounded-sm bg-muted" aria-hidden="true">
                {!trying && <div className="h-full bg-primary" style={{ width: `${elapsed}%` }} />}
              </div>
            </div>

            {primary('Try now', 'button-try-now')}
            {haveAccount}
          </section>
        ) : (
          <section
            className="mt-3 flex flex-col rounded-xl border-[1.5px] border-warn bg-background p-5"
            data-testid="signup-hold-network"
          >
            <div className="flex items-center gap-2 text-warn-text">
              <Wifi className="h-[15px] w-[15px]" aria-hidden="true" />
              <span className="font-mono text-[10.5px] uppercase tracking-eyebrow">busy network</span>
            </div>
            <h2 className="mt-2 font-display text-[28px] leading-[1.08] tracking-[-0.01em]">Your network is full for this hour</h2>
            <p className="mt-2.5 text-[15px] leading-normal text-muted-foreground">
              This network address has reached this hour&apos;s limit. Your details are kept. Switch between Wi-Fi and mobile data, or come back within the hour.
            </p>
            {primary('Try again', 'button-try-again')}
            {haveAccount}
          </section>
        )}

        <p className="mt-5 text-center font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground">
          {LOCATION_PRIVACY_LINE}
        </p>

        <div className="mt-3">
          <Button onClick={onStartOver} variant="outline" className="w-full rounded-md py-3" data-testid="button-start-over">
            Start over
          </Button>
        </div>
      </div>

      <LoginModal open={showLogin} onOpenChange={setShowLogin} />
    </div>
  );
}
