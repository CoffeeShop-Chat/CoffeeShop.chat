import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2, MapPin } from 'lucide-react';
import type { PublicJoinPolicy } from '@shared/schema';
import {
  checkNearby,
  getBrowserPosition,
  JoinLocationError,
  locationProblemMessage,
  nearbyHelp,
  tooFarMessage,
  type JoinPass,
} from '@/lib/joinPolicy';

/** "I'm here": one position fix, one yes/no from the server. The fix is kept only as the pass. */
export function NearbyCard({ policy, onNearby }: { policy: PublicJoinPolicy; onNearby: (pass: JoinPass) => void }) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');

  const check = async () => {
    setMessage('');
    setChecking(true);
    try {
      const pos = await getBrowserPosition();
      if (await checkNearby(pos.latitude, pos.longitude)) {
        onNearby({ joinLatitude: pos.latitude, joinLongitude: pos.longitude });
      } else {
        setMessage(tooFarMessage(policy));
      }
    } catch (e) {
      setMessage(locationProblemMessage(e instanceof JoinLocationError ? e.problem : 'network', policy));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4" data-testid="nearby-card">
      <div className="flex items-start gap-3">
        <MapPin className="mt-0.5 h-5 w-5 flex-none text-crema-text" aria-hidden="true" />
        <div>
          <p className="font-display text-lg leading-tight text-foreground">I'm here</p>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{nearbyHelp(policy)}</p>
        </div>
      </div>
      {message && <p className="text-sm text-destructive" role="alert" data-testid="text-nearby-message">{message}</p>}
      <Button onClick={check} disabled={checking} className="gap-2 rounded-md py-4 text-base" data-testid="button-check-location">
        {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : message ? 'Check again' : 'Check my location'}
      </Button>
    </div>
  );
}
