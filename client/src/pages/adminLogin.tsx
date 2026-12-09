import { useState, FormEvent, useEffect } from 'react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, AlertCircle, ArrowRight } from 'lucide-react';
import { adminPanelUrl } from '@/lib/adminPanelPath';
import SecondStep from '@/components/admin/twoStep/SecondStep';
import type { SecondStep as Step, SignedInAdmin } from '@/lib/adminTwoStep';
import { reloadIfUpdated } from '@/lib/appBuild';

export default function AdminLogin() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  // After the password: the second sign-in step (code or set-up), required for every admin.
  const [step, setStep] = useState<Step | null>(null);

  // A password already accepted in this browser (page reloaded mid-sign-in): carry on at the second step.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/check-auth', { credentials: 'include' })
      .then((r) => (reloadIfUpdated(r) ? null : r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (data.isAdmin) setLocation(adminPanelUrl());
        else if (data.pendingStep === 'code' || data.pendingStep === 'setup') setStep(data.pendingStep);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [setLocation]);

  const openPanel = (admin: SignedInAdmin | null) => {
    setLocation(adminPanelUrl(admin?.mustChangePassword ? '?changePassword=required' : ''));
  };

  // Add noindex meta tag to prevent search engine indexing
  useEffect(() => {
    const metaTag = document.createElement('meta');
    metaTag.name = 'robots';
    metaTag.content = 'noindex, nofollow';
    document.head.appendChild(metaTag);

    return () => {
      // Cleanup on unmount
      if (document.head.contains(metaTag)) {
        document.head.removeChild(metaTag);
      }
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setAttemptsRemaining(null);
    setLoading(true);

    try {
      const response = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });

      // The server was updated since this page loaded: an old page cannot do the
      // new sign-in. Reload; the password is already accepted, so the new page
      // carries on at the second step.
      if (reloadIfUpdated(response)) return;

      const data = await response.json();

      if (!response.ok) {
        setError(data.message || 'Login failed');
        if (data.attemptsRemaining !== undefined) {
          setAttemptsRemaining(data.attemptsRemaining);
        }
        if (data.lockedUntil) {
          const lockTime = new Date(data.lockedUntil);
          const now = new Date();
          const minutesRemaining = Math.ceil((lockTime.getTime() - now.getTime()) / 60000);
          setError(`Account locked. Try again in ${minutesRemaining} minute(s).`);
        }
        return;
      }

      // Password accepted: the second step comes next.
      setPassword('');
      setStep(data.step === 'code' ? 'code' : 'setup');
    } catch (err) {
      setError('Network error. Please try again.');
      console.error('Login error:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10">
        {/* Brand */}
        <div className="mb-7 flex items-center gap-2.5">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-secondary font-display text-xl text-secondary-foreground">c</span>
          <div>
            <div className="font-display text-xl leading-none">coffeeshop<span className="text-primary">.</span></div>
            <div className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">admin console</div>
          </div>
        </div>

        {step ? (
          <SecondStep
            step={step}
            email={email || undefined}
            onDone={openPanel}
            onBackToPassword={(message) => { setStep(null); setError(message ?? ''); }}
          />
        ) : (<>
        <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— staff entrance ——</div>
        <h1 className="mt-2 font-display text-4xl leading-none">Mind the room.</h1>
        <p className="mt-2.5 text-[15px] text-muted-foreground">
          Welcome back, moderator. Sign in with your admin credentials.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
              {attemptsRemaining !== null && attemptsRemaining > 0 && (
                <AlertDescription className="mt-1 text-xs">
                  {attemptsRemaining} attempt(s) remaining
                </AlertDescription>
              )}
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">Email Address</Label>
            <Input
              id="email"
              type="email"
              placeholder="admin@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={loading}
              autoComplete="email"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Password</Label>
              <button
                type="button"
                onClick={() => setLocation(adminPanelUrl('/reset-password'))}
                className="text-xs text-primary hover:underline"
              >
                Forgot?
              </button>
            </div>
            <Input
              id="password"
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              disabled={loading}
              autoComplete="current-password"
            />
          </div>

          <Button
            type="submit"
            className="w-full gap-2 bg-primary text-primary-foreground hover:bg-crema-deep"
            disabled={loading || !email || !password}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in…
              </>
            ) : (
              <>Sign in <ArrowRight className="h-4 w-4" /></>
            )}
          </Button>
        </form>

        <div className="mt-6 rounded-lg border border-border bg-card p-3">
          <span className="mr-1.5 font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">heads up</span>
          <span className="text-xs text-muted-foreground">
            Every action here is recorded with timestamp + IP-hash. All login attempts are logged and monitored.
          </span>
        </div>
        </>)}
      </div>
    </div>
  );
}
