import { useEffect, useState } from 'react';
import { useRoute, useLocation } from 'wouter';
import { useMutation } from '@tanstack/react-query';
import { Check, X, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/queryClient';
import { AuthStatusScreen } from '@/components/auth/AuthStatusScreen';

export default function VerifyEmail() {
  const [, params] = useRoute('/verify-email/:token');
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying');
  const [message, setMessage] = useState('');

  const verifyMutation = useMutation({
    mutationFn: async (token: string) => {
      const response = await apiRequest('GET', `/api/users/verify-email/${token}`);
      return response.json();
    },
    onSuccess: (data) => {
      setStatus('success');
      setMessage(data.message || 'Email verified successfully!');

      // Redirect to profile tab after 2 seconds
      setTimeout(() => {
        window.location.href = '/#profile';
      }, 2000);
    },
    onError: (error: any) => {
      setStatus('error');
      setMessage(error.message || 'Verification failed. The link may be invalid or expired.');
    },
  });

  useEffect(() => {
    if (params?.token) {
      verifyMutation.mutate(params.token);
    } else {
      setStatus('error');
      setMessage('Invalid verification link.');
    }
  }, [params?.token]);

  if (status === 'verifying') {
    return (
      <AuthStatusScreen eyebrow="verifying" title="Quick check —" icon={<Loader2 className="h-9 w-9 animate-spin" />}>
        <p>Confirming your email address…</p>
      </AuthStatusScreen>
    );
  }

  if (status === 'success') {
    return (
      <AuthStatusScreen tone="success" eyebrow="verified" title="You're in." icon={<Check className="h-9 w-9" strokeWidth={2.2} />}>
        <p>{message}</p>
        <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> taking you to your profile…
        </p>
      </AuthStatusScreen>
    );
  }

  return (
    <AuthStatusScreen tone="danger" eyebrow="off the menu" title="Verification failed." icon={<X className="h-9 w-9" strokeWidth={2.2} />}>
      <p>{message}</p>
      <p>The link may have expired or already been used — you can request a new one from your profile.</p>
      <Button onClick={() => setLocation('/')} className="w-full">Back to the bar</Button>
    </AuthStatusScreen>
  );
}
