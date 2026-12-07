import { useState, FormEvent, useEffect } from 'react';
import { useLocation } from 'wouter';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthStatusScreen } from '@/components/auth/AuthStatusScreen';
import { adminPanelUrl } from '@/lib/adminPanelPath';

export default function AdminPasswordResetRequest() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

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
    setSuccess(false);
    setLoading(true);

    try {
      const response = await fetch('/api/admin/auth/request-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.message || 'Failed to process request');
        return;
      }

      setSuccess(true);
      setEmail('');
    } catch (err) {
      setError('Network error. Please try again.');
      console.error('Password reset request error:', err);
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <AuthStatusScreen
        tone="success"
        eyebrow="check your inbox"
        title="Link sent, if you're staff."
        icon={<Check className="h-9 w-9" strokeWidth={2.2} />}
      >
        <p>
          If an admin account exists with that email, a password reset link has been sent. Check your
          inbox and spam folder — it expires in 1 hour.
        </p>
        <p className="font-mono text-[10.5px] uppercase tracking-[0.1em]">
          for security, we don't disclose whether an email exists
        </p>
        <Button onClick={() => setLocation(adminPanelUrl('/login'))} className="w-full">
          Back to login
        </Button>
      </AuthStatusScreen>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— staff entrance ——</div>
        <h1 className="mb-2 font-display text-[34px] font-medium leading-none text-foreground">
          Reset your key.
        </h1>
        <p className="mb-6 text-[15px] leading-[1.45] text-muted-foreground">
          Enter your admin email and we'll send a reset link.
        </p>

        {error && (
          <div className="mb-5 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-[13px] leading-snug text-destructive" data-testid="error-message">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email" className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Email address</Label>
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

          <Button type="submit" className="w-full" disabled={loading || !email}>
            {loading ? 'Sending reset link…' : 'Send reset link'}
          </Button>
          <button
            type="button"
            onClick={() => setLocation(adminPanelUrl('/login'))}
            disabled={loading}
            className="block w-full text-center font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            back to login
          </button>
        </form>

        <p className="mt-6 border-t border-border pt-6 text-center font-mono text-[10.5px] tracking-[0.02em] text-muted-foreground">
          for security, we don't disclose whether an email exists in our system
        </p>
      </div>
    </div>
  );
}
