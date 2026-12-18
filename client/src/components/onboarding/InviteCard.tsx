import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowRight, Loader2, LogIn } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { getAdAttribution } from '@/lib/adAttribution';
import { trackMetaLead } from '@/lib/metaPixel';

export function InviteCard({ onValid, onSignIn }: { onValid: (code: string) => void; onSignIn?: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  // "Request an invitation" branch
  const [requesting, setRequesting] = useState(false);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [ageAttested, setAgeAttested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestDone, setRequestDone] = useState(false);

  const submit = async () => {
    setError('');
    setChecking(true);
    try {
      const res = await fetch('/api/invite/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (data.valid) onValid(code.trim());
      else setError('That invite code is not valid. Check it and try again.');
    } catch {
      setError('Could not check the code. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  const submitRequest = async () => {
    setRequestError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/invite/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: email.trim(), message: message.trim() || undefined, ageAttested }),
      });
      if (res.ok) {
        setRequestDone(true);
        // Count the request for ad testing (which ad, if any, brought the visit).
        // The server's reply is the same whether or not a row was written, so a
        // repeat request from one email is counted again here.
        const ad = getAdAttribution();
        trackEvent('generate_lead', {
          method: 'invite_request',
          utm_source: ad.utm_source,
          utm_medium: ad.utm_medium,
          utm_campaign: ad.utm_campaign,
          utm_content: ad.utm_content,
        });
        trackMetaLead();
      }
      else if (res.status === 429) setRequestError('Too many requests from your connection. Please try again later.');
      else setRequestError('Please enter a valid email address and confirm you are 18 or older.');
    } catch {
      setRequestError('Could not submit the request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {onSignIn && (
        <>
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4" data-testid="invite-sign-in-block">
            <div>
              <p className="font-display text-lg leading-tight text-foreground">Already have an account?</p>
              <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
                Invite codes are only for creating a new account.
              </p>
            </div>
            <Button
              onClick={onSignIn}
              variant="secondary"
              className="w-full gap-1.5 rounded-md"
              data-testid="button-invite-sign-in"
            >
              <LogIn className="h-4 w-4" /> Sign in
            </Button>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="h-px flex-1 bg-border" />
            <span className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">or use an invite code</span>
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
      <Input
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) submit(); }}
        placeholder="ABCD-1234"
        autoCapitalize="characters"
        className="text-center font-mono text-lg tracking-widest"
        data-testid="input-invite-code"
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button onClick={submit} disabled={!code.trim() || checking} className="gap-2 rounded-md py-4 text-base">
        {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Continue <ArrowRight className="h-4 w-4" /></>}
      </Button>

      {requestDone ? (
        <p className="mt-2 text-sm text-muted-foreground" data-testid="text-request-confirmation">
          Thanks — if your request is approved you'll receive an invitation by email.
        </p>
      ) : requesting ? (
        <div className="mt-2 flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-medium">Request an invitation</p>
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            data-testid="input-request-email"
          />
          <Textarea
            value={message}
            onChange={(e) => setMessage(e.target.value.slice(0, 500))}
            placeholder="How did you hear about us? (optional)"
            rows={2}
            data-testid="input-request-message"
          />
          <label className="flex items-start gap-2 text-sm text-muted-foreground">
            <Checkbox
              checked={ageAttested}
              onCheckedChange={(v) => setAgeAttested(v === true)}
              data-testid="checkbox-request-age"
            />
            <span>I confirm I am 18 or older.</span>
          </label>
          {requestError && <p className="text-sm text-destructive">{requestError}</p>}
          <Button
            onClick={submitRequest}
            disabled={!email.trim() || !ageAttested || submitting}
            variant="secondary"
            className="rounded-md"
            data-testid="button-submit-request"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send request'}
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setRequesting(true)}
          className="mt-2 text-sm text-primary underline underline-offset-4"
          data-testid="button-show-request-form"
        >
          Don't have a code? Request an invitation
        </button>
      )}
    </div>
  );
}
