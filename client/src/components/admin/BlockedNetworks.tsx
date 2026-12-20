import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { useToast } from '../ui/use-toast';
import { liftIpBan, type IpBanRow } from '@/lib/abuseToolsApi';
import { formatDateTime, relativeTime } from '@/lib/abuseTools';

interface BlockedNetworksProps {
  bans: IpBanRow[] | null;
  loading: boolean;
  failed: boolean;
  onReload: () => void;
}

const th = 'text-left p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground';

/** Users › Blocked networks: active network blocks (GET/DELETE /api/admin/ip-bans). Never shows a hash. */
export default function BlockedNetworks({ bans, loading, failed, onReload }: BlockedNetworksProps) {
  const [lifting, setLifting] = useState<IpBanRow | null>(null);
  const { toast } = useToast();

  async function lift(ban: IpBanRow) {
    try {
      await liftIpBan(ban.id);
      toast({ title: 'Block lifted', description: 'New sign-ups from this network are allowed again.' });
    } catch {
      toast({ title: "Couldn't lift the block", description: 'Try again.', variant: 'destructive' });
    } finally {
      setLifting(null);
      onReload();
    }
  }

  return (
    <div className="space-y-4">
      <p className="max-w-[720px] text-sm text-muted-foreground">
        A blocked network can't create new accounts. Accounts that already exist are not affected — ban them from
        “Same network” on a user. Networks are started from a user, never typed in.
      </p>

      {loading && !bans ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-[18px] rounded-md" />
          <Skeleton className="h-[18px] w-4/5 rounded-md" />
        </div>
      ) : failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive bg-destructive/10 px-4 py-3 text-[13px] text-foreground">
          Couldn't load blocked networks.
          <Button size="sm" variant="outline" onClick={onReload}>Retry</Button>
        </div>
      ) : !bans || bans.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-6 py-8 text-center">
          <p className="font-medium text-foreground">No networks are blocked</p>
          <p className="mt-1 text-[13px] text-muted-foreground">Block one from “Same network” on a user.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>Reason</th>
                  <th className={th}>Blocks new sign-ups until</th>
                  <th className={th}>Accounts from it</th>
                  <th className={th}>Created</th>
                  <th className={`${th} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {bans.map(ban => (
                  <tr key={ban.id} className="border-b border-border align-top last:border-0">
                    <td className="max-w-[360px] p-4 text-sm text-foreground">{ban.reason}</td>
                    <td className="p-4">
                      <span className="block text-sm font-medium text-foreground">{relativeTime(new Date(ban.expiresAt))}</span>
                      <span className="block text-[12.5px] text-muted-foreground">{formatDateTime(new Date(ban.expiresAt))}</span>
                    </td>
                    <td className="p-4 text-sm text-foreground">
                      {ban.accountCount} {ban.accountCount === 1 ? 'account' : 'accounts'}
                    </td>
                    <td className="p-4 font-mono text-xs tracking-cap text-muted-foreground">
                      {ban.createdAt ? relativeTime(new Date(ban.createdAt)) : '—'}
                    </td>
                    <td className="p-4 text-right">
                      <Button size="sm" variant="outline" onClick={() => setLifting(ban)}>Lift…</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {lifting && (
        <AlertDialog open onOpenChange={(open) => { if (!open) setLifting(null); }}>
          <AlertDialogContent className="max-w-[420px]">
            <AlertDialogHeader>
              <AlertDialogTitle>Lift this block?</AlertDialogTitle>
              <AlertDialogDescription>New sign-ups from this network will be allowed again straight away.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction onClick={() => lift(lifting)} className="bg-foreground text-background hover:bg-foreground/90">
                Lift block
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
