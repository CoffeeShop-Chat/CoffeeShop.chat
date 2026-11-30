import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { useToast } from '../ui/use-toast';
import { apiRequest } from '@/lib/queryClient';

interface InviteRequestRow {
  id: string;
  email: string;
  message: string | null;
  status: 'pending' | 'approved' | 'denied';
  emailSent: boolean;
  createdAt: string;
  reviewedAt: string | null;
  code: string | null;
  codeStatus: 'unused' | 'used' | 'revoked' | null;
}

const STATUSES = ['pending', 'approved', 'denied'] as const;

export default function InviteRequestsQueue() {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending');
  const [rows, setRows] = useState<InviteRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/invite-requests?status=${status}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load invite requests');
      setRows(await res.json());
    } catch {
      toast({ title: 'Error', description: 'Failed to load invite requests', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [status, toast]);

  useEffect(() => { load(); }, [load]);

  async function act(id: string, action: 'approve' | 'deny' | 'delete') {
    try {
      setBusyId(id);
      const res = action === 'delete'
        ? await apiRequest('DELETE', `/api/admin/invite-requests/${id}`)
        : await apiRequest('POST', `/api/admin/invite-requests/${id}/${action}`);
      if (!res.ok) throw new Error(String(res.status));
      if (action === 'approve') {
        const data = await res.json();
        toast({
          title: `Approved — code ${data.code}`,
          description: data.emailSent ? 'Invitation emailed.' : 'Email NOT sent — deliver this code manually.',
          variant: data.emailSent ? 'default' : 'destructive',
        });
      } else {
        toast({ title: action === 'deny' ? 'Request denied' : 'Request deleted' });
      }
      await load();
    } catch {
      toast({ title: 'Error', description: `Failed to ${action} the request`, variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {STATUSES.map((s) => (
          <Button key={s} size="sm" variant={s === status ? 'default' : 'outline'} onClick={() => setStatus(s)}>
            {s}
          </Button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No {status} requests.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{r.email}</p>
                  <p className="text-xs text-muted-foreground">
                    requested {new Date(r.createdAt).toLocaleString()}
                    {r.reviewedAt && ` · reviewed ${new Date(r.reviewedAt).toLocaleString()}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {r.status === 'pending' && (
                    <>
                      <Button size="sm" disabled={busyId === r.id} onClick={() => act(r.id, 'approve')}>Approve</Button>
                      <Button size="sm" variant="outline" disabled={busyId === r.id} onClick={() => act(r.id, 'deny')}>Deny</Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" disabled={busyId === r.id} onClick={() => act(r.id, 'delete')}>Delete</Button>
                </div>
              </div>
              {r.message && <p className="mt-2 text-sm text-muted-foreground">{r.message}</p>}
              {r.status === 'approved' && (
                <p className="mt-2 font-mono text-sm">
                  {r.code}{' '}
                  <span className={r.emailSent ? 'text-muted-foreground' : 'text-destructive'}>
                    {r.emailSent ? '· emailed' : '· NOT emailed — deliver manually'}
                  </span>
                  {r.codeStatus === 'used' && <span className="text-muted-foreground"> · code used (signed up)</span>}
                  {r.codeStatus === 'revoked' && <span className="text-destructive"> · code REVOKED — do not hand out</span>}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
