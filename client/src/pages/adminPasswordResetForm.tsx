import { useState, FormEvent, useEffect } from 'react';
import { useLocation, useRoute } from 'wouter';
import { Check, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthStatusScreen } from '@/components/auth/AuthStatusScreen';
import { cn } from '@/lib/utils';
import { adminPanelUrl } from '@/lib/adminPanelPath';

// The password rules checked by validatePassword(), in order. Single source of
// truth for the requirements checklist and the strength-meter denominator, so
// they can't drift if a rule is added/removed.
const PASSWORD_REQUIREMENTS = [
  'At least 12 characters',
  'At least one uppercase letter',
  'At least one lowercase letter',
  'At least one number',
  'At least one special character',
] as const;

export default function AdminPasswordResetForm() {
  const [, setLocation] = useLocation();
  const [, params] = useRoute<{ token: string }>(adminPanelUrl('/reset-password/:token'));
  const token = params?.token || '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('Invalid reset link. Please request a new password reset.');
    }
  }, [token]);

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

  const validatePassword = (password: string): string[] => {
    const errors: string[] = [];
    if (password.length < 12) {
      errors.push('At least 12 characters');
    }
    if (!/[A-Z]/.test(password)) {
      errors.push('At least one uppercase letter');
    }
    if (!/[a-z]/.test(password)) {
      errors.push('At least one lowercase letter');
    }
    if (!/[0-9]/.test(password)) {
      errors.push('At least one number');
    }
    if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)) {
      errors.push('At least one special character');
    }
    return errors;
  };

  useEffect(() => {
    if (newPassword) {
      setValidationErrors(validatePassword(newPassword));
    } else {
      setValidationErrors([]);
    }
  }, [newPassword]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      setLoading(false);
      return;
    }

    const errors = validatePassword(newPassword);
    if (errors.length > 0) {
      setError('Password does not meet requirements');
      setLoading(false);
      return;
    }

    try {
      const response = await fetch('/api/admin/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });

      const data = await response.json();

      if (!response.ok) {
        if (data.errors) {
          setValidationErrors(data.errors);
        }
        setError(data.message || 'Failed to reset password');
        return;
      }

      setSuccess(true);
      // Redirect to login after 3 seconds
      setTimeout(() => {
        setLocation(adminPanelUrl('/login'));
      }, 3000);
    } catch (err) {
      setError('Network error. Please try again.');
      console.error('Password reset error:', err);
    } finally {
      setLoading(false);
    }
  };

  // 4-segment strength meter (fewer outstanding requirements = stronger)
  const metReqs = newPassword ? PASSWORD_REQUIREMENTS.length - validationErrors.length : 0;
  const meterFilled = Math.min(4, Math.ceil((metReqs / PASSWORD_REQUIREMENTS.length) * 4));
  const meterLabel = !newPassword
    ? ''
    : validationErrors.length === 0
      ? 'strong'
      : validationErrors.length <= 2
        ? 'medium'
        : 'weak';
  const meterColor = meterLabel === 'weak'
    ? 'bg-destructive'
    : meterLabel === 'medium'
      ? 'bg-warn'
      : 'bg-success';

  if (success) {
    return (
      <AuthStatusScreen
        tone="success"
        eyebrow="all set"
        title="New password, same key."
        icon={<Check className="h-9 w-9" strokeWidth={2.2} />}
      >
        <p>Password reset successfully — you can sign in with your new credentials.</p>
        <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> taking you to login…
        </p>
      </AuthStatusScreen>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— reset your key ——</div>
        <h1 className="mb-2 font-display text-[34px] font-medium leading-none text-foreground">
          New password,<br />same key.
        </h1>
        <p className="mb-6 text-[15px] leading-[1.45] text-muted-foreground">
          Choose a strong password for your admin account.
        </p>

        {error && (
          <div className="mb-5 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-[13px] leading-snug text-destructive" data-testid="error-message">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="newPassword" className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">New password</Label>
            <div className="relative">
              <Input
                id="newPassword"
                type={showPassword ? 'text' : 'password'}
                placeholder="at least 12 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                disabled={loading}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-0 top-0 grid h-full w-10 place-items-center text-muted-foreground hover:text-foreground"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {newPassword && (
              <div className="space-y-1.5 pt-1">
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className={cn('h-1 flex-1 rounded-full transition-colors', i <= meterFilled ? meterColor : 'bg-border')} />
                  ))}
                </div>
                <div className="font-mono text-[10.5px] tracking-[0.04em] text-muted-foreground">
                  {meterLabel} · {newPassword.length} chars
                </div>
              </div>
            )}
          </div>

          {validationErrors.length > 0 && (
            <ul className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3.5">
              {PASSWORD_REQUIREMENTS.map((requirement) => {
                const isMet = !validationErrors.includes(requirement);
                return (
                  <li key={requirement} className="flex items-center gap-2 font-mono text-[10.5px] tracking-[0.02em]">
                    <span className={isMet ? 'text-success' : 'text-muted-foreground'}>
                      {isMet ? '✓' : '○'}
                    </span>
                    <span className={isMet ? 'text-success' : 'text-muted-foreground'}>
                      {requirement.toLowerCase()}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="space-y-2">
            <Label htmlFor="confirmPassword" className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Confirm</Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                placeholder="type it again"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                disabled={loading}
                autoComplete="new-password"
              />
            </div>
            {confirmPassword && confirmPassword !== newPassword && (
              <p className="font-mono text-[10.5px] tracking-[0.02em] text-destructive">passwords do not match</p>
            )}
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={
              loading ||
              !newPassword ||
              !confirmPassword ||
              newPassword !== confirmPassword ||
              validationErrors.length > 0
            }
          >
            {loading ? 'Resetting password…' : 'Reset password'}
          </Button>
        </form>

        <p className="mt-6 border-t border-border pt-6 text-center font-mono text-[10.5px] tracking-[0.02em] text-muted-foreground">
          after resetting, sign in with your new credentials
        </p>
      </div>
    </div>
  );
}
