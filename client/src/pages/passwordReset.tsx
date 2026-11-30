import { useState } from 'react';
import { useRoute, useLocation } from 'wouter';
import { useMutation } from '@tanstack/react-query';
import { Check, X, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { AuthStatusScreen } from '@/components/auth/AuthStatusScreen';
import { cn } from '@/lib/utils';

export default function PasswordReset() {
  const [, params] = useRoute('/password-reset/:token');
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [status, setStatus] = useState<'input' | 'success' | 'error'>('input');

  const resetMutation = useMutation({
    mutationFn: async (data: { password: string }) => {
      const response = await apiRequest('POST', `/api/auth/password-reset/${params?.token}`, data);
      return response.json();
    },
    onSuccess: () => {
      setStatus('success');
      // Redirect to home after 3 seconds
      setTimeout(() => {
        setLocation('/');
      }, 3000);
    },
    onError: (error: any) => {
      setStatus('error');
      toast({
        title: "Password reset failed",
        description: error.message || "The reset link may be invalid or expired",
        variant: "destructive",
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!password) {
      toast({
        title: "Password required",
        description: "Please enter a new password",
        variant: "destructive",
      });
      return;
    }

    if (password.length < 12) {
      toast({
        title: "Password too short",
        description: "Password must be at least 12 characters long",
        variant: "destructive",
      });
      return;
    }

    if (password !== confirmPassword) {
      toast({
        title: "Passwords don't match",
        description: "Please make sure both passwords match",
        variant: "destructive",
      });
      return;
    }

    resetMutation.mutate({ password });
  };

  const getPasswordStrength = (pwd: string) => {
    if (pwd.length === 0) return { strength: 0, label: '', color: '' };

    let strength = 0;
    if (pwd.length >= 12) strength++;
    if (/[a-z]/.test(pwd)) strength++;
    if (/[A-Z]/.test(pwd)) strength++;
    if (/[0-9]/.test(pwd)) strength++;
    if (/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pwd)) strength++;

    if (strength <= 2) return { strength, label: 'Weak', color: 'bg-destructive/100' };
    if (strength <= 3) return { strength, label: 'Medium', color: 'bg-warn' };
    if (strength <= 4) return { strength, label: 'Strong', color: 'bg-success/100' };
    return { strength, label: 'Very Strong', color: 'bg-success' };
  };

  const passwordStrength = getPasswordStrength(password);
  const meterFilled = { Weak: 1, Medium: 2, Strong: 3, 'Very Strong': 4 }[passwordStrength.label] ?? 0;
  const meterColor = passwordStrength.label === 'Weak' ? 'bg-destructive'
    : passwordStrength.label === 'Medium' ? 'bg-warn' : 'bg-success';

  if (!params?.token) {
    return (
      <AuthStatusScreen tone="danger" eyebrow="dead link" title="Invalid reset link." icon={<X className="h-9 w-9" strokeWidth={2.2} />}>
        <p>This password reset link isn't valid — request a fresh one to continue.</p>
        <Button onClick={() => setLocation('/')} className="w-full">Back to the bar</Button>
      </AuthStatusScreen>
    );
  }

  if (status === 'success') {
    return (
      <AuthStatusScreen tone="success" eyebrow="all set" title="New password, saved." icon={<Check className="h-9 w-9" strokeWidth={2.2} />}>
        <p>You can sign in with your new password now.</p>
        <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> taking you home…
        </p>
      </AuthStatusScreen>
    );
  }

  if (status === 'error') {
    return (
      <AuthStatusScreen tone="danger" eyebrow="off the menu" title="Reset failed." icon={<X className="h-9 w-9" strokeWidth={2.2} />}>
        <p>The reset link may be invalid or expired — request a new one and try again.</p>
        <Button onClick={() => setLocation('/')} className="w-full">Back to the bar</Button>
      </AuthStatusScreen>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— set a fresh one ——</div>
        <h1 className="mb-2 font-display text-[34px] font-medium leading-none text-foreground">
          New password,<br />same chair.
        </h1>
        <p className="mb-6 text-[15px] leading-[1.45] text-muted-foreground">
          Pick something only you'd write on a napkin.
        </p>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="password" className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">New password</Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="at least 12 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="absolute right-0 top-0 grid h-full w-10 place-items-center text-muted-foreground hover:text-foreground"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {password && (
              <div className="space-y-1.5 pt-1">
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className={cn('h-1 flex-1 rounded-full transition-colors', i <= meterFilled ? meterColor : 'bg-border')} />
                  ))}
                </div>
                <div className="font-mono text-[10.5px] tracking-[0.04em] text-muted-foreground">
                  {passwordStrength.label.toLowerCase()} · {password.length} chars
                </div>
              </div>
            )}
            <p className="font-mono text-[10.5px] tracking-[0.02em] text-muted-foreground">
              min 12 chars · upper, lower, number &amp; symbol
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword" className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Confirm</Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showConfirmPassword ? "text" : "password"}
                placeholder="type it again"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="absolute right-0 top-0 grid h-full w-10 place-items-center text-muted-foreground hover:text-foreground"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
              >
                {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <Button type="submit" className="w-full" disabled={resetMutation.isPending}>
            {resetMutation.isPending ? 'Saving…' : 'Save & sign in'}
          </Button>
          <button
            type="button"
            onClick={() => setLocation('/')}
            className="block w-full text-center font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground"
          >
            remember it? sign in
          </button>
        </form>
      </div>
    </div>
  );
}
