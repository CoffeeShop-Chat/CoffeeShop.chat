import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { useToast } from '../ui/use-toast';
import { Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import {
  IDENTITY_MAX,
  buildServerIdentity,
  describeIdentitySaveError,
  toServerIdentityForm,
  type ServerIdentityForm,
} from '@/lib/serverIdentity';
import type { ServerIdentity } from '@shared/schema';

/** The "Server" block above the Joining form: what people see about this server before they join. */
export default function ServerIdentitySettings() {
  const [form, setForm] = useState<ServerIdentityForm | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();

  const load = useCallback(() => {
    setLoadFailed(false);
    fetch('/api/admin/server-identity', { credentials: 'include' })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((identity: ServerIdentity) => setForm(toServerIdentityForm(identity)))
      .catch(() => setLoadFailed(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  if (!form) {
    if (loadFailed) {
      return (
        <div className="flex flex-col items-center gap-3 py-6">
          <p className="text-sm text-destructive" role="alert">Could not load the server details.</p>
          <Button type="button" variant="outline" onClick={load}>Try again</Button>
        </div>
      );
    }
    return <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const set = (patch: Partial<ServerIdentityForm>) => { setError(''); setForm((prev) => (prev ? { ...prev, ...patch } : prev)); };

  const save = async () => {
    const built = buildServerIdentity(form);
    if (!built.ok) { setError(built.message); return; }
    setError('');
    try {
      setSaving(true);
      const res = await apiRequest('PUT', '/api/admin/server-identity', built.identity);
      setForm(toServerIdentityForm(await res.json()));
      toast({ title: 'Server details saved', description: 'People see them the next time they look this server up.' });
    } catch (e) {
      setError(describeIdentitySaveError(e instanceof Error ? e.message : undefined));
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <legend className="float-left w-full font-medium text-lg">Server</legend>
      <p className="text-[13px] leading-snug text-muted-foreground">
        Shown to people before they join this server from the app. Leave the name empty to show this server's address.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="server-name">Server name</Label>
        <Input id="server-name" value={form.name} maxLength={IDENTITY_MAX.name} onChange={(e) => set({ name: e.target.value })} data-testid="input-server-name" />
      </div>
      <div className="grid items-end gap-4 [grid-template-columns:repeat(auto-fit,minmax(11rem,1fr))]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="operator-name">Run by</Label>
          <Input id="operator-name" value={form.operatorName} maxLength={IDENTITY_MAX.operatorName} onChange={(e) => set({ operatorName: e.target.value })} data-testid="input-operator-name" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="operator-contact">Contact</Label>
          <Input id="operator-contact" value={form.operatorContact} maxLength={IDENTITY_MAX.operatorContact} onChange={(e) => set({ operatorContact: e.target.value })} aria-describedby="operator-contact-help" data-testid="input-operator-contact" />
        </div>
      </div>
      <p id="operator-contact-help" className="text-[13px] text-muted-foreground">
        The contact is public: anyone who looks this server up can read it.
      </p>

      {error && <p className="text-sm text-destructive" role="alert" data-testid="text-server-error">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={saving} data-testid="button-save-server">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save server details'}
        </Button>
      </div>
    </fieldset>
  );
}
