import {useGrant} from "./AdminPermissions";
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, HelpCircle, MinusCircle } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../ui/sheet';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Switch } from '../ui/switch';
import { Label } from '../ui/label';
import { Skeleton } from '../ui/skeleton';
import SharedNetworkCaution from './SharedNetworkCaution';
import BulkBanDialog from './BulkBanDialog';
import BlockNetworkDialog from './BlockNetworkDialog';
import { fetchSameNetwork, type NetworkUser, type SameNetworkResult } from '@/lib/abuseToolsApi';
import { relativeTime, selectAllUpTo, toggleSelection } from '@/lib/abuseTools';

interface SameNetworkPanelProps {
  user: { id: string; username: string };
  onClose: () => void;
  /** Something changed (bans, a network block): the caller should reload its lists. */
  onChanged: () => void;
}

function ago(value: string | null): string {
  return value ? relativeTime(new Date(value)) : '—';
}

function AccountRow({ u, checked, onToggle, secondary }: {
  u: NetworkUser; checked: boolean; onToggle: () => void; secondary?: boolean;
}) {
  const canBan=useGrant("bans");
  const id = `sn-${secondary ? 'near' : 'same'}-${u.id}`;
  return (
    <li className={`grid grid-cols-[28px_1fr_auto] items-center gap-3 px-4 py-3 ${u.isBanned ? 'bg-muted/60' : ''}`}>
      {canBan?<Checkbox id={id} checked={checked} disabled={u.isBanned} onCheckedChange={onToggle} aria-label={`Select ${u.username}`} />:<span/>}
      <label htmlFor={id} className="min-w-0 space-y-0.5">
        <span className="block truncate text-sm font-medium text-foreground">{u.username}</span>
        <span className="block text-[12.5px] text-muted-foreground">
          Created {ago(u.createdAt)}{secondary ? ' · different network' : ` · active ${ago(u.lastActive)}`}
        </span>
      </label>
      {u.isBanned && (
        <span className="rounded border-[1.5px] border-destructive px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-destructive">
          Banned
        </span>
      )}
    </li>
  );
}

/** "Accounts from this network" (GET /api/admin/users/:id/same-network). */
export default function SameNetworkPanel({ user, onClose, onChanged }: SameNetworkPanelProps) {
  const [withNearby, setWithNearby] = useState(false);
  const [data, setData] = useState<SameNetworkResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const canBan=useGrant("bans");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<'ban' | 'block' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setData(await fetchSameNetwork(user.id, withNearby));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [user.id, withNearby]);

  useEffect(() => { load(); }, [load]);

  const same = data?.users ?? [];
  const nearby = data?.createdNearby ?? [];
  const everyone = [...same, ...nearby];
  const selectable = same.filter(u => !u.isBanned).map(u => u.id);
  const allSelected = selectable.length > 0 && selectable.every(id => selected.has(id));
  const selectedUsers = everyone.filter(u => selected.has(u.id));
  const networkKnown = data?.networkKnown ?? false;

  function toggleAll() {
    setSelected(prev => {
      if (allSelected) {
        const next = new Set(prev);
        selectable.forEach(id => next.delete(id));
        return next;
      }
      return selectAllUpTo(prev, selectable);
    });
  }

  function finished() {
    setDialog(null);
    setSelected(new Set());
    onChanged();
    load();
  }

  let body: ReactNode;
  if (loading && !data) {
    body = (
      <div className="space-y-3" aria-busy="true">
        {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[52px] rounded-xl" />)}
        <p className="text-[13px] text-muted-foreground">Looking for accounts from the same network…</p>
      </div>
    );
  } else if (failed) {
    body = (
      <div className="flex flex-col items-center gap-2 py-10 text-center">
        <AlertCircle className="h-10 w-10 text-destructive" aria-hidden="true" />
        <p className="font-medium">Couldn't load accounts</p>
        <p className="text-[13px] text-muted-foreground">Check your connection, then try again. Nothing was changed.</p>
        <Button variant="outline" size="sm" onClick={load}>Try again</Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-4">
        {!networkKnown ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <HelpCircle className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">This account signed up before networks were recorded</p>
            <p className="text-[13px] text-muted-foreground">
              Networks are kept for accounts created from 16 December 2026. “Within an hour” still works.
            </p>
          </div>
        ) : same.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <MinusCircle className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">No other accounts from this network</p>
            <p className="text-[13px] text-muted-foreground">Turn on “within an hour” to look wider.</p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              {canBan && <div className="flex items-center gap-2.5 text-[13px] font-medium">
                <Checkbox id="sn-all" checked={allSelected} onCheckedChange={toggleAll} disabled={selectable.length === 0} />
                <label htmlFor="sn-all">Select all not banned</label>
              </div>}
              <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Same network · {same.length}</span>
            </div>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {same.map(u => (
                <AccountRow key={u.id} u={u} checked={selected.has(u.id)} onToggle={() => setSelected(s => toggleSelection(s, u.id))} />
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="sn-nearby" className="space-y-0.5">
              <span className="block text-sm font-medium">Also show accounts created within an hour of this one</span>
              <span className="block text-[12.5px] font-normal text-muted-foreground">From any network — a weaker signal.</span>
            </Label>
            <Switch id="sn-nearby" checked={withNearby} onCheckedChange={setWithNearby} />
          </div>
          {withNearby && (
            nearby.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-3 text-[13px] text-muted-foreground">
                {loading ? 'Loading…' : 'No other accounts were created within an hour.'}
              </p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-dashed border-border">
                {nearby.map(u => (
                  <AccountRow key={u.id} u={u} secondary checked={selected.has(u.id)} onToggle={() => setSelected(s => toggleSelection(s, u.id))} />
                ))}
              </ul>
            )
          )}
        </div>
      </div>
    );
  }

  const otherCount = same.length;
  return (
    <>
      <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 bg-background p-0 sm:max-w-[560px]">
          <SheetHeader className="space-y-1.5 border-b border-border p-6 pb-4 text-left">
            <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">Accounts from this network</div>
            <SheetTitle className="font-display text-2xl">{user.username}</SheetTitle>
            <SheetDescription>
              {loading && !data ? 'Looking…' : networkKnown
                ? `${otherCount} other ${otherCount === 1 ? 'account' : 'accounts'} signed up from the same network.`
                : 'Sign-up network not on record.'}
            </SheetDescription>
          </SheetHeader>

          <div className="px-6 pt-4">
            <SharedNetworkCaution />
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-4">{body}</div>

          {canBan && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-6 py-4">
            <div className="flex flex-col gap-1">
              <Button
                variant="outline"
                onClick={() => setDialog('block')}
                disabled={!networkKnown || loading || failed}
                aria-describedby={!networkKnown && data ? 'sn-block-why' : undefined}
              >
                Block this network for new sign-ups…
              </Button>
              {!networkKnown && data && (
                <span id="sn-block-why" className="text-[12px] text-muted-foreground">Not available: no network on record.</span>
              )}
            </div>
            <Button variant="destructive" onClick={() => setDialog('ban')} disabled={selectedUsers.length === 0}>
              Ban {selectedUsers.length > 0 ? `${selectedUsers.length} ` : ''}selected…
            </Button>
          </div>}
        </SheetContent>
      </Sheet>

      {dialog === 'ban' && (
        <BulkBanDialog users={selectedUsers} onClose={() => setDialog(null)} onDone={finished} />
      )}
      {dialog === 'block' && (
        <BlockNetworkDialog user={user} onClose={() => setDialog(null)} onDone={finished} />
      )}
    </>
  );
}
