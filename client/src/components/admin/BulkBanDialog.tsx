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
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { useToast } from '../ui/use-toast';
import { bulkBan } from '@/lib/abuseToolsApi';
import { bulkBanResultText, usernamePreview } from '@/lib/abuseTools';

const REASON_MAX = 500;

interface BulkBanDialogProps {
  users: Array<{ id: string; username: string }>;
  onClose: () => void;
  /** Called after the server answered, so the caller can reload and clear its selection. */
  onDone: () => void;
}

/** Confirm a permanent ban of several accounts at once (POST /api/admin/users/bulk-ban). */
export default function BulkBanDialog({ users, onClose, onDone }: BulkBanDialogProps) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();
  const { shown, more } = usernamePreview(users.map(u => u.username));
  const count = users.length;
  const noun = count === 1 ? 'account' : 'accounts';
  const reasonMissing = reason.trim().length === 0;

  async function confirm() {
    if (reasonMissing || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await bulkBan(users.map(u => u.id), reason.trim());
      toast({
        title: bulkBanResultText(result),
        description: result.skipped > 0 ? 'Skipped accounts were already banned, gone, or admins.' : undefined,
      });
      onDone();
    } catch {
      setError("Couldn't ban these accounts. Nobody was banned — try again.");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <div className="font-mono text-[10px] uppercase tracking-eyebrow text-destructive">Permanent</div>
          <DialogTitle className="font-display text-2xl">Ban {count} {noun}?</DialogTitle>
          <DialogDescription>
            They will be signed out now and can't sign in again. Bans can be lifted one by one later.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-1.5 rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground">
          {shown.map(name => <li key={name}>{name}</li>)}
          {more > 0 && <li className="text-muted-foreground">and {more} more</li>}
        </ul>

        <div className="space-y-2">
          <Label htmlFor="bulk-ban-reason">Reason <span className="text-destructive">*</span></Label>
          <Textarea
            id="bulk-ban-reason"
            value={reason}
            maxLength={REASON_MAX}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What these accounts did, so the ban can be reviewed later"
            aria-describedby="bulk-ban-reason-count"
          />
          <p id="bulk-ban-reason-count" className="text-right font-mono text-[11px] text-muted-foreground">
            {reason.length} / {REASON_MAX}
          </p>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive bg-destructive/10 p-3 text-[13px] text-foreground">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-destructive" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={confirm} disabled={reasonMissing || busy} aria-busy={busy}>
            {busy ? (<><Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />Banning…</>) : `Ban ${count} ${noun}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
