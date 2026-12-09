import { useEffect, useState, ReactNode } from 'react';
import { Loader2, Copy, Download } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { CodeInput } from './CodeInput';
import {
  backupCodesText,
  confirmMove,
  getTwoStepStatus,
  groupKey,
  makeNewBackupCodes,
  qrImageSource,
  startMove,
  type EnrolmentDetails,
} from '@/lib/adminTwoStep';

/**
 * Security, in the admin panel's header: the second sign-in step's state, new
 * backup codes, and moving to a new phone. Both changes ask for a code from the
 * current app first. Design canvas: "In the panel · Security".
 */

interface SecurityDialogProps {
  open: boolean;
  onClose: () => void;
  email: string;
}

type View = 'overview' | 'codes-ask' | 'codes-show' | 'move-ask' | 'move-scan' | 'move-confirm' | 'move-done';

const row = 'flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4';

function Row({ title, detail, action }: { title: string; detail: ReactNode; action?: ReactNode }) {
  return (
    <div className={row}>
      <div className="min-w-[240px] flex-1 space-y-1">
        <div className="text-[15px] font-medium">{title}</div>
        <div className="text-[13px] text-muted-foreground">{detail}</div>
      </div>
      {action}
    </div>
  );
}

export default function SecurityDialog({ open, onClose, email }: SecurityDialogProps) {
  const [view, setView] = useState<View>('overview');
  const [status, setStatus] = useState<{ enabledAt: string | null; backupCodesLeft: number } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [move, setMove] = useState<EnrolmentDetails | null>(null);

  const load = () => getTwoStepStatus().then(setStatus).catch(() => setError('Could not load your security settings.'));

  useEffect(() => {
    if (!open) return;
    setView('overview');
    setCode('');
    setError('');
    setCodes([]);
    setMove(null);
    load();
  }, [open]);

  const go = (next: View) => { setCode(''); setError(''); setView(next); };

  async function run(action: () => Promise<void>) {
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  const askCode = (lead: string, submitLabel: string, onSubmit: () => void, id: string) => (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <p className="text-sm text-muted-foreground">{lead}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <CodeInput id={id} value={code} onChange={setCode} invalid={!!error} disabled={busy} />
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => go('overview')}>Cancel</Button>
        <Button type="submit" className="h-11 flex-1" disabled={busy || code.length !== 6}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : submitLabel}
        </Button>
      </div>
    </form>
  );

  const enabled = status?.enabledAt ? new Date(status.enabledAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">your account</div>
          <DialogTitle className="font-display text-3xl font-medium leading-none">Security</DialogTitle>
          <DialogDescription className="sr-only">Two-step sign-in, backup codes and moving to a new phone.</DialogDescription>
        </DialogHeader>

        {view === 'overview' && (
          <div className="space-y-4">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Row
              title="Two-step sign-in"
              detail={enabled ? `Authenticator app added on ${enabled}` : '…'}
              action={<span className="rounded-full border border-success px-2.5 py-1 font-mono text-[11px] uppercase tracking-cap text-success">on · required</span>}
            />
            <Row
              title="Backup codes"
              detail={status ? `${status.backupCodesLeft} of 10 left. Making new ones cancels the old ones.` : '…'}
              action={<Button variant="outline" className="h-11" onClick={() => go('codes-ask')} data-testid="button-new-backup-codes">Make new codes</Button>}
            />
            <Row
              title="New phone?"
              detail="Move sign-in to another app. The old one stops working."
              action={<Button variant="outline" className="h-11" onClick={() => go('move-ask')} data-testid="button-move-phone">Move to a new phone</Button>}
            />
            <p className="border-t border-border pt-4 text-xs text-muted-foreground">
              Both buttons ask for a code from your current app first. Lost the phone and the backup codes? Whoever runs the server can reset it with a command.
            </p>
          </div>
        )}

        {view === 'codes-ask' && askCode(
          'Type the code your app shows now. Your old backup codes stop working once the new ones are made.',
          'Make new codes',
          () => run(async () => { setCodes(await makeNewBackupCodes(code)); setView('codes-show'); load(); }),
          'security-codes-code',
        )}

        {view === 'codes-show' && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">These are shown only now. Keep them somewhere safe, away from your phone.</p>
            <ul aria-label="Backup codes" className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-[17px] tracking-wide">
              {codes.map((c) => <li key={c} className="rounded-lg bg-background px-2 py-1.5">{c}</li>)}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="h-11 flex-1 gap-2" onClick={() => navigator.clipboard.writeText(codes.join('\n')).catch(() => {})}>
                <Copy className="h-4 w-4" />Copy all
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 flex-1 gap-2"
                onClick={() => {
                  const url = URL.createObjectURL(new Blob([backupCodesText(codes, email)], { type: 'text/plain' }));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'coffeeshop-admin-backup-codes.txt';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-4 w-4" />Download .txt
              </Button>
            </div>
            <Button className="h-11 w-full" onClick={() => go('overview')}>Done</Button>
          </div>
        )}

        {view === 'move-ask' && askCode(
          'Type the code your current app shows now. Nothing changes until the new app is confirmed.',
          'Continue',
          () => run(async () => { setMove(await startMove(code)); setCode(''); setView('move-scan'); }),
          'security-move-code',
        )}

        {view === 'move-scan' && move && (
          <div className="flex flex-col items-center gap-4">
            <p className="text-center text-sm">Scan this with the authenticator app on your new phone.</p>
            <div className="rounded-xl bg-secondary p-3">
              <img src={qrImageSource(move.qrSvg)} width={176} height={176} alt="QR code to scan with your new authenticator app" />
            </div>
            <div className="w-full space-y-2">
              <p className="text-[13px] text-muted-foreground">Can't scan? Type this key into the app instead:</p>
              <code className="block rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-base tracking-wide">{groupKey(move.secret)}</code>
            </div>
            <Button className="h-11 w-full" onClick={() => go('move-confirm')}>I've added it</Button>
          </div>
        )}

        {view === 'move-confirm' && askCode(
          'Type the code the new app shows. The old app stops working once this matches.',
          'Confirm',
          () => run(async () => { await confirmMove(code); setView('move-done'); }),
          'security-move-confirm',
        )}

        {view === 'move-done' && (
          <div className="space-y-4">
            <p className="text-sm">Done. Sign in with the new app from now on. Your backup codes still work.</p>
            <Button className="h-11 w-full" onClick={() => go('overview')}>Back to Security</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
