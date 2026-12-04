import { Button } from '@/components/ui/button';
import { LogIn } from 'lucide-react';
import type { PublicJoinPolicy } from '@shared/schema';
import { usesCode, usesLocation, type JoinPass } from '@/lib/joinPolicy';
import { InviteCard } from './InviteCard';
import { NearbyCard } from './NearbyCard';

/**
 * The cards a newcomer needs for this server's joining rule: the "I'm here" card
 * for location rules, the code card for code rules, and a sign-in affordance when
 * `onSignIn` is passed (inside the code card under `code`, below the cards under
 * the location rules). Under `open` it shows only that sign-in button, if any.
 */
export function JoinGate({
  policy,
  onPass,
  onSignIn,
}: {
  policy: PublicJoinPolicy;
  onPass: (pass: JoinPass) => void;
  onSignIn?: () => void;
}) {
  const nearby = usesLocation(policy.rule);
  const code = usesCode(policy.rule);

  return (
    <div className="flex flex-col gap-4">
      {nearby && <NearbyCard policy={policy} onNearby={onPass} />}
      {nearby && code && (
        <div className="flex items-center gap-2.5">
          <span className="h-px flex-1 bg-border" />
          <span className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">or</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      )}
      {code && <InviteCard onValid={(inviteCode) => onPass({ inviteCode })} onSignIn={nearby ? undefined : onSignIn} />}
      {(nearby || !code) && onSignIn && (
        <Button onClick={onSignIn} variant="secondary" className="w-full gap-1.5 rounded-md" data-testid="button-join-sign-in">
          <LogIn className="h-4 w-4" /> Already have an account? Sign in
        </Button>
      )}
    </div>
  );
}
