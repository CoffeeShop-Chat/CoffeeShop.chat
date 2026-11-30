import { useEffect, useState } from 'react';
import { useRoute, useLocation } from 'wouter';
import { useMutation } from '@tanstack/react-query';
import { Check, X, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/queryClient';
import { AuthStatusScreen } from '@/components/auth/AuthStatusScreen';

export default function MagicLink() {
  const [, params] = useRoute('/magic-link/:token');
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<'authenticating' | 'success' | 'error'>('authenticating');
  const [message, setMessage] = useState('');
  const [username, setUsername] = useState('');

  const authenticateMutation = useMutation({
    mutationFn: async (token: string) => {
      const response = await apiRequest('GET', `/api/auth/magic-link/${token}`);
      return response.json();
    },
    onSuccess: (data) => {
      setStatus('success');
      setUsername(data.username || 'user');
      setMessage(data.message || 'Successfully authenticated!');

      // Redirect to home page after 2 seconds
      setTimeout(() => {
        window.location.href = '/';
      }, 2000);
    },
    onError: (error: any) => {
      setStatus('error');
      setMessage(error.message || 'Authentication failed. The link may be invalid or expired.');
    },
  });

  useEffect(() => {
    if (params?.token) {
      authenticateMutation.mutate(params.token);
    } else {
      setStatus('error');
      setMessage('Invalid magic link.');
    }
  }, [params?.token]);

  if (status === 'authenticating') {
    return (
      <AuthStatusScreen eyebrow="signing in" title="One moment —" icon={<Loader2 className="h-9 w-9 animate-spin" />}>
        <p>Authenticating your magic link…</p>
      </AuthStatusScreen>
    );
  }

  if (status === 'success') {
    return (
      <AuthStatusScreen
        tone="success"
        eyebrow="welcome back"
        title={username ? `Hey, ${username}.` : "You're in."}
        icon={<Check className="h-9 w-9" strokeWidth={2.2} />}
      >
        <p>You're signed in.</p>
        <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> taking you home…
        </p>
      </AuthStatusScreen>
    );
  }

  return (
    <AuthStatusScreen tone="danger" eyebrow="link expired" title="That link's cold." icon={<X className="h-9 w-9" strokeWidth={2.2} />}>
      <p>{message}</p>
      <p>Magic links expire after 15 minutes — request a fresh one to sign in.</p>
      <Button onClick={() => setLocation('/')} className="w-full">Back to the bar</Button>
    </AuthStatusScreen>
  );
}
