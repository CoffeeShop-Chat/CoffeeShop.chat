import { useState } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { useToast } from '../ui/use-toast';
import SharedNetworkCaution from './SharedNetworkCaution';
import { createIpBan } from '@/lib/abuseToolsApi';
import {
  DURATION_PRESETS,
  blockDays,
  blockEndsAt,
  durationLabel,
  formatDateTime,
  relativeTime,
  type DurationChoice,
} from '@/lib/abuseTools';

interface BlockNetworkDialogProps {
  user: { id: string; username: string };
  onClose: () => void;
  onDone: () => void;
}

/** Refuse new sign-ups from this user's sign-up network (POST /api/admin/ip-bans). */
export default function BlockNetworkDialog({ user, onClose, onDone }: BlockNetworkDialogProps) {
  const [reason, setReason] = useState('');
  const [choice, setChoice] = useState<DurationChoice>('1d');
  const [acknowledged, setAcknowledged] = useState(false);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();

  const days = blockDays(choice, custom);
  const endsAt = days ? blockEndsAt(days) : null;
  const canSubmit = acknowledged && reason.trim().length > 0 && days !== null && !busy;

  async function confirm() {
    if (!canSubmit || days === null) return;
    setBusy(true);
    setError(null);
    try {
      const { ipBan } = await createIpBan(user.id, reason.trim(), days);
      toast({ title: `Network blocked until ${formatDateTime(new Date(ipBan.expiresAt))}` });
      onDone();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't block this network. Try again.");
      setBusy(false);
    }
  }

  const options: Array<{ id: DurationChoice; label: string }> = [
    ...DURATION_PRESETS.map(p => ({ id: p.id as DurationChoice, label: p.label })),
    { id: 'custom', label: 'Custom…' },
  ];

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">From {user.username}</div>
          <DialogTitle className="font-display text-2xl">Block this network for new sign-ups</DialogTitle>
          <DialogDescription>
            Nobody on this network can create a new account until the block ends. Accounts that already exist are not
            affected — use “Ban selected” for those.
          </DialogDescription>
        </DialogHeader>

        <SharedNetworkCaution>
          A shared network — a café's Wi-Fi, a campus, a mobile carrier — can hold many real people. A long block can
          stop all of them joining.
        </SharedNetworkCaution>

        <div className="space-y-2">
          <Label htmlFor="block-network-reason">Reason <span className="text-destructive">*</span></Label>
          <Input
            id="block-network-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why this network is blocked"
          />
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">Block for</legend>
          <div className="flex flex-wrap gap-2">
            {options.map(o => (
              <Button
                key={o.id}
                type="button"
                size="sm"
                variant={choice === o.id ? 'default' : 'outline'}
                aria-pressed={choice === o.id}
                className={choice === o.id ? 'rounded-full bg-foreground text-background hover:bg-foreground/90' : 'rounded-full'}
                onClick={() => setChoice(o.id)}
              >
                {o.label}
              </Button>
            ))}
          </div>
          {choice === 'custom' && (
            <div className="flex items-center gap-2 text-sm">
              <Label htmlFor="block-network-days">Days</Label>
              <Input
                id="block-network-days"
                type="number"
                min={1}
                max={365}
                inputMode="numeric"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="1–365"
                className="w-24"
                aria-invalid={custom !== '' && days === null}
              />
              {custom !== '' && days === null && <span className="text-destructive">Enter 1 to 365.</span>}
            </div>
          )}
          {endsAt && (
            <p className="text-[13px] text-muted-foreground">
              Ends <strong className="text-foreground">{formatDateTime(endsAt)}</strong> ({relativeTime(endsAt)}).
            </p>
          )}
        </fieldset>

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={acknowledged} disabled={busy}
            onChange={event => setAcknowledged(event.target.checked)} />
          I understand this can prevent unrelated users on a mobile carrier or shared Wi-Fi from joining.
        </label>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive bg-destructive/10 p-3 text-[13px] text-foreground">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-destructive" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={confirm} disabled={!canSubmit} aria-busy={busy} className="bg-foreground text-background hover:bg-foreground/90">
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
            {days ? `Block for ${durationLabel(days)}` : 'Block'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
