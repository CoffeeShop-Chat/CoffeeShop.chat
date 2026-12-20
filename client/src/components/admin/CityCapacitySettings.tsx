import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useToast } from '../ui/use-toast';

type City = { city: string; country: string; active: number; pending: number; refused: number; limit: number | null };
const url = '/api/admin/city-capacity';
const key = (row: City) => row.country + '/' + row.city;

export default function CityCapacitySettings() {
  const { toast } = useToast();
  const [selected, setSelected] = useState('Bangladesh/Dhaka');
  const [draft, setDraft] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const { data, isError, refetch } = useQuery<City[]>({
    queryKey: [url],
    queryFn: async () => (await apiRequest('GET', url)).json(),
    refetchInterval: 15000,
  });
  const current = data?.find(row => key(row) === selected);
  const value = draft ?? String(current?.limit ?? '');
  const invalid = value !== '' && (!/^\d+$/.test(value) || Number(value) > 1000000);
  async function save() {
    if (!current || invalid || saving) return;
    setSaving(true);
    try {
      await apiRequest('PUT', url, {
        country: current.country, city: current.city, limit: value === '' ? null : Number(value),
      });
      await refetch();
      setDraft(undefined);
      toast({ title: 'City limit saved', description: current.city + ' · ' + (value || 'Unlimited') });
    } catch (error) {
      toast({ title: 'Could not confirm city limit', description: (error as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }
  const visible = data?.filter(c => key(c) === selected || c.limit !== null || c.active || c.pending || c.refused);
  return (
    <section className="space-y-3 border-t pt-5">
      <h3 className="font-semibold">Manual city access</h3>
      <p className="text-sm text-muted-foreground">
        One place per account while connected or recently active. GPS and Anywhere use no city places.
        Global signup limits still apply. Lowering a limit leaves existing visits in place.
      </p>
      {isError && <p role="alert">Could not refresh city data. <button type="button" onClick={() => refetch()}>Retry</button></p>}
      {!data && !isError && <p>Loading city limits…</p>}
      {data && <>
        <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); void save(); }}>
          <label className="grid gap-1 text-sm">City
            <select className="h-10 rounded-md border bg-background px-2" disabled={saving} value={selected}
              onChange={e => { setSelected(e.target.value); setDraft(undefined); }}>
              {data.map(c => <option key={key(c)} value={key(c)}>{c.city}, {c.country}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Concurrent places
            <Input disabled={saving} placeholder="Unlimited" inputMode="numeric" value={value}
              aria-invalid={invalid} onChange={e => setDraft(e.target.value)} />
          </label>
          <Button type="submit" disabled={saving || isError || invalid || draft === undefined}>
            {saving ? 'Saving…' : 'Save limit'}
          </Button>
        </form>
        <p className="text-sm text-muted-foreground">Leave blank for unlimited access. Set 0 to pause new visits.</p>
        {invalid && <p role="alert">Enter a whole number from 0 to 1,000,000.</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead><tr><th className="text-left">City</th><th>Active</th><th>Pending</th><th>Limit</th><th>Refused</th></tr></thead>
            <tbody>{visible?.map(c => <tr key={key(c)} className="border-t">
              <th scope="row" className="py-2 text-left font-normal">{c.city}</th>
              <td>{c.active}</td><td>{c.pending}</td><td>{c.limit ?? 'Unlimited'}</td><td>{c.refused}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Refreshes every 15 seconds. Refused counts requests since restart, including retries.</p>
      </>}
    </section>
  );
}
