import { useEffect, useState, FormEvent, ReactNode } from 'react';
import { Loader2, Copy, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { CodeInput } from './CodeInput';
import {
  backupCodesText,
  cancelSignIn,
  confirmSetup,
  groupKey,
  qrImageSource,
  startSetup,
  TwoStepError,
  verifySecondStep,
  type EnrolmentDetails,
  type SecondStep as Step,
  type SignedInAdmin,
} from '@/lib/adminTwoStep';

/**
 * The second sign-in step, after the password: the code screen (or a backup
 * code), or the three set-up screens for an admin who has not set it up.
 * Wording and layout: design canvas "Admin two-step sign-in".
 */

interface SecondStepProps {
  step: Step;
  email?: string;
  onDone: (admin: SignedInAdmin | null) => void;
  /** Back to the email and password form (the half-open session is thrown away first). */
  onBackToPassword: (message?: string) => void;
}

type Screen = 'code' | 'backup' | 'scan' | 'confirm' | 'codes';

const eyebrow = 'font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text';
const title = 'mt-2 font-display text-4xl leading-none';
const lead = 'mt-2.5 text-[15px] text-muted-foreground';
const primary = 'w-full gap-2 bg-primary text-primary-foreground hover:bg-crema-deep';

function Problem({ children, detail }: { children: ReactNode; detail?: ReactNode }) {
  return (
    <div role="alert" className="mt-6 rounded-xl border border-destructive px-3.5 py-3">
      <p className="text-sm text-foreground">{children}</p>
      {detail && <p className="mt-1 text-xs text-destructive">{detail}</p>}
    </div>
  );
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const names = ['add', 'confirm', 'backup codes'];
  return (
    <ol className="mt-5 flex gap-2 font-mono text-[10.5px] uppercase tracking-cap">
      {names.map((name, i) => {
        const n = i + 1;
        const done = n < at;
        const current = n === at;
        return (
          <li
            key={name}
            aria-current={current ? 'step' : undefined}
            className={`flex-1 border-t-2 pt-1.5 ${done ? 'border-success text-muted-foreground' : current ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}`}
          >
            {n} · {name}
            {done && ' ✓'}
          </li>
        );
      })}
    </ol>
  );
}

function LinkButton({ children, onClick, muted, testId }: { children: ReactNode; onClick: () => void; muted?: boolean; testId?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId} className={`text-[13px] hover:underline ${muted ? 'text-muted-foreground' : 'text-primary'}`}>
      {children}
    </button>
  );
}

export default function SecondStep({ step, email, onDone, onBackToPassword }: SecondStepProps) {
  const [screen, setScreen] = useState<Screen>(step === 'code' ? 'code' : 'scan');
  const [code, setCode] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<TwoStepError | null>(null);
  const [enrolment, setEnrolment] = useState<EnrolmentDetails | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [signedIn, setSignedIn] = useState<SignedInAdmin | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState('');

  const locked = !!problem?.lockedUntil;

  // The set-up screens need a new key from the server first.
  useEffect(() => {
    if (step !== 'setup') return;
    let cancelled = false;
    startSetup()
      .then((details) => { if (!cancelled) setEnrolment(details); })
      .catch((e: TwoStepError) => { if (!cancelled) handleError(e); });
    return () => { cancelled = true; };
  }, [step]);

  function handleError(e: unknown) {
    const error = e instanceof TwoStepError ? e : new TwoStepError('Something went wrong.');
    if (error.needsPassword) {
      onBackToPassword('Your sign-in timed out. Enter your password again.');
      return;
    }
    setProblem(error);
  }

  async function backToPassword() {
    try { await cancelSignIn(); } catch { /* already gone */ }
    onBackToPassword();
  }

  async function submitCode(value = code) {
    if (value.length !== 6 || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { admin } = await verifySecondStep({ code: value });
      onDone(admin);
    } catch (e) {
      setCode('');
      handleError(e);
    } finally {
      setBusy(false);
    }
  }

  async function submitBackup(e: FormEvent) {
    e.preventDefault();
    if (!backupCode.trim() || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { admin } = await verifySecondStep({ backupCode });
      onDone(admin);
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitSetup(value = code) {
    if (value.length !== 6 || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await confirmSetup(value);
      setSignedIn(result.admin);
      setCodes(result.backupCodes);
      setScreen('codes');
    } catch (e) {
      setCode('');
      handleError(e);
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setCopied('');
    }
  }

  function download() {
    const blob = new Blob([backupCodesText(codes, signedIn?.email ?? email ?? '')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'coffeeshop-admin-backup-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  const lockedDetail = problem?.lockedUntil
    ? `Try again at ${new Date(problem.lockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. A backup code does not skip the pause.`
    : undefined;

  if (screen === 'code') {
    return (
      <>
        <div className={eyebrow}>—— step 2 of 2 ——</div>
        <h1 className={title}>One more step.</h1>
        <p className={lead}>Open your authenticator app and type the 6-digit code it shows for CoffeeShop admin.</p>
        {problem && (locked ? (
          <Problem detail={lockedDetail}>Too many wrong codes. Sign-in is paused for 15 minutes.</Problem>
        ) : problem.attemptsRemaining !== undefined ? (
          <Problem detail={`${problem.attemptsRemaining} ${problem.attemptsRemaining === 1 ? 'try' : 'tries'} left`}>
            That code didn't match. Codes change every 30 seconds, so try the newest one.
          </Problem>
        ) : (
          <Problem>{problem.message}</Problem>
        ))}
        <form className="mt-6 space-y-2" onSubmit={(e) => { e.preventDefault(); submitCode(); }}>
          <CodeInput id="two-step-code" value={code} onChange={setCode} onComplete={submitCode} invalid={!!problem && !locked} disabled={locked || busy} />
          <Button type="submit" className={`${primary} mt-2`} disabled={locked || busy || code.length !== 6} data-testid="button-verify-code">
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Checking…</> : 'Verify'}
          </Button>
        </form>
        <div className="mt-4 flex flex-wrap justify-between gap-3">
          <LinkButton onClick={() => { setProblem(locked ? problem : null); setScreen('backup'); }} testId="link-use-backup-code">Use a backup code instead</LinkButton>
          <LinkButton muted onClick={backToPassword}>Back to sign in</LinkButton>
        </div>
        <div className="mt-6 rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
          <span className="mr-1.5 font-mono text-[9.5px] uppercase tracking-cap">heads up</span>
          Every admin signs in with a code. Lost your phone? Use a backup code, or ask whoever runs the server to reset it.
        </div>
      </>
    );
  }

  if (screen === 'backup') {
    return (
      <>
        <div className={eyebrow}>—— step 2 of 2 ——</div>
        <h1 className={title}>Use a backup code.</h1>
        <p className={lead}>Type one of the backup codes you saved when you set up two-step sign-in. Each code works once.</p>
        {problem && (locked ? (
          <Problem detail={lockedDetail}>Too many wrong codes. Sign-in is paused for 15 minutes.</Problem>
        ) : problem.attemptsRemaining !== undefined ? (
          <Problem detail={`${problem.attemptsRemaining} ${problem.attemptsRemaining === 1 ? 'try' : 'tries'} left`}>
            That backup code didn't work. It may have been used already.
          </Problem>
        ) : (
          <Problem>{problem.message}</Problem>
        ))}
        <form className="mt-6 space-y-2" onSubmit={submitBackup}>
          <Label htmlFor="backup-code">Backup code</Label>
          <Input
            id="backup-code"
            value={backupCode}
            onChange={(e) => setBackupCode(e.target.value)}
            autoComplete="one-time-code"
            spellCheck={false}
            autoCapitalize="none"
            autoFocus
            disabled={locked || busy}
            className="h-12 font-mono text-lg tracking-wider"
            data-testid="input-backup-code"
          />
          <p className="text-xs text-muted-foreground">Eight letters and numbers. The dash is optional.</p>
          <Button type="submit" className={`${primary} mt-2`} disabled={locked || busy || !backupCode.trim()} data-testid="button-verify-backup">
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Checking…</> : 'Verify'}
          </Button>
        </form>
        <div className="mt-4 flex flex-wrap justify-between gap-3">
          <LinkButton onClick={() => { setProblem(locked ? problem : null); setScreen('code'); }}>Use the code from my app</LinkButton>
          <LinkButton muted onClick={backToPassword}>Back to sign in</LinkButton>
        </div>
        <div className="mt-6 rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
          <span className="mr-1.5 font-mono text-[9.5px] uppercase tracking-cap">after this</span>
          Once you are in, open Security and make new backup codes if you are running low.
        </div>
      </>
    );
  }

  if (screen === 'scan') {
    return (
      <>
        <div className={eyebrow}>—— set up · 1 of 3 ——</div>
        <h1 className={title}>Lock the door twice.</h1>
        <p className={lead}>Every admin now signs in with a password and a code from their phone. Setting it up takes about a minute.</p>
        <Steps at={1} />
        {problem && <Problem>{problem.message}</Problem>}
        <div className="mt-5 flex flex-col items-center gap-4 rounded-2xl border border-border bg-card p-5">
          <p className="text-center text-sm">Scan this with your authenticator app.</p>
          <div className="rounded-xl bg-secondary p-3">
            {enrolment ? (
              <img src={qrImageSource(enrolment.qrSvg)} width={176} height={176} alt="QR code to scan with your authenticator app" data-testid="img-two-step-qr" />
            ) : (
              <div className="grid h-[176px] w-[176px] place-items-center"><Loader2 className="h-6 w-6 animate-spin text-secondary-foreground" /></div>
            )}
          </div>
          <div className="w-full space-y-2 border-t border-border pt-3.5">
            <p className="text-[13px] text-muted-foreground">Can't scan? Type this key into the app instead:</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-base tracking-wide" data-testid="text-two-step-key">
                {enrolment ? groupKey(enrolment.secret) : '…'}
              </code>
              <Button type="button" variant="outline" className="h-11" disabled={!enrolment} onClick={() => enrolment && copy(enrolment.secret, 'key')}>
                {copied === 'key' ? 'Copied' : 'Copy'}
              </Button>
            </div>
            {email && (
              <p className="text-xs text-muted-foreground">It shows up in the app as <span className="text-foreground">CoffeeShop admin ({email})</span>.</p>
            )}
          </div>
        </div>
        <p className="mt-3.5 text-xs text-muted-foreground">
          Any authenticator app works, and they are free: Google Authenticator, Microsoft Authenticator, 2FAS, Aegis, or Passwords on iPhone.
        </p>
        <Button type="button" className={`${primary} mt-4`} disabled={!enrolment} onClick={() => { setProblem(null); setCode(''); setScreen('confirm'); }} data-testid="button-added-it">
          I've added it
        </Button>
        <div className="mt-3 text-center">
          <LinkButton muted onClick={backToPassword}>Sign out and do this later</LinkButton>
        </div>
      </>
    );
  }

  if (screen === 'confirm') {
    return (
      <>
        <div className={eyebrow}>—— set up · 2 of 3 ——</div>
        <h1 className={title}>Check it works.</h1>
        <p className={lead}>Type the 6-digit code your app now shows for CoffeeShop admin. Nothing is switched on until this matches.</p>
        <Steps at={2} />
        {problem && (locked ? (
          <Problem detail={lockedDetail}>Too many wrong codes. Sign-in is paused for 15 minutes.</Problem>
        ) : problem.attemptsRemaining !== undefined ? (
          <Problem detail={`${problem.attemptsRemaining} ${problem.attemptsRemaining === 1 ? 'try' : 'tries'} left`}>
            That code didn't match. Check the phone's clock is set automatically, then try the newest code.
          </Problem>
        ) : (
          <Problem>{problem.message}</Problem>
        ))}
        <form className="mt-5 space-y-2" onSubmit={(e) => { e.preventDefault(); submitSetup(); }}>
          <CodeInput id="two-step-setup-code" value={code} onChange={setCode} onComplete={submitSetup} invalid={!!problem && !locked} disabled={locked || busy} />
          <Button type="submit" className={`${primary} mt-2`} disabled={locked || busy || code.length !== 6} data-testid="button-confirm-setup">
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Checking…</> : 'Confirm'}
          </Button>
        </form>
        <div className="mt-4">
          <LinkButton onClick={() => { setProblem(null); setScreen('scan'); }}>Back to the QR code</LinkButton>
        </div>
      </>
    );
  }

  // screen === 'codes'
  return (
    <>
      <div className={eyebrow}>—— set up · 3 of 3 ——</div>
      <h1 className={title}>Keep a spare key.</h1>
      <p className={lead}>
        If you lose your phone, each of these codes signs you in once. They are shown only now. Keep them somewhere safe, away from your phone, like a password manager.
      </p>
      <Steps at={3} />
      <div className="mt-5 space-y-3.5 rounded-2xl border border-border bg-card p-4">
        <ul aria-label="Backup codes" className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-[17px] tracking-wide" data-testid="list-backup-codes">
          {codes.map((c) => <li key={c} className="rounded-lg bg-background px-2 py-1.5">{c}</li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-11 flex-1 gap-2" onClick={() => copy(codes.join('\n'), 'codes')}>
            <Copy className="h-4 w-4" />{copied === 'codes' ? 'Copied' : 'Copy all'}
          </Button>
          <Button type="button" variant="outline" className="h-11 flex-1 gap-2" onClick={download}>
            <Download className="h-4 w-4" />Download .txt
          </Button>
        </div>
      </div>
      <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm">
        <Checkbox checked={saved} onCheckedChange={(v) => setSaved(v === true)} className="mt-0.5" data-testid="checkbox-codes-saved" />
        <span>I have saved these codes somewhere other than my phone.</span>
      </label>
      <Button type="button" className={`${primary} mt-4`} disabled={!saved} onClick={() => onDone(signedIn)} data-testid="button-finish-setup">
        Finish and open the panel
      </Button>
    </>
  );
}
