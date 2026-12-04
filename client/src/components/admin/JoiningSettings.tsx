import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { useToast } from '../ui/use-toast';
import { AlertTriangle, Loader2, MapPin } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { buildPolicy, describeSaveError, formatRadius, parseNumber, toJoinPolicyForm, usesCode, usesLocation, type JoinPolicyForm } from '@/lib/joinPolicy';
import type { JoinPolicy, JoinRule } from '@shared/schema';

const RULE_OPTIONS: { value: JoinRule; title: string; help: string }[] = [
  { value: 'open', title: 'Anyone', help: 'No code and no location check.' },
  { value: 'code', title: 'People with an invitation code', help: 'The strongest control. You decide exactly who gets in.' },
  { value: 'nearby', title: 'People who are nearby', help: 'Checked once, when they sign up. They stay members after they leave.' },
  { value: 'nearby_or_code', title: 'People who are nearby, or have a code', help: 'Visitors join on the spot; everyone else needs a code from you.' },
];

export default function JoiningSettings() {
  const [form, setForm] = useState<JoinPolicyForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(() => {
    setLoadFailed(false);
    fetch('/api/admin/join-policy', { credentials: 'include' })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((p: JoinPolicy) => setForm(toJoinPolicyForm(p)))
      .catch(() => setLoadFailed(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  if (!form) {
    if (loadFailed) {
      return (
        <div className="flex flex-col items-center gap-3 py-10">
          <p className="text-sm text-destructive" role="alert">Could not load the joining rule.</p>
          <Button type="button" variant="outline" onClick={load}>Try again</Button>
        </div>
      );
    }
    return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const set = (patch: Partial<JoinPolicyForm>) => { setError(''); setForm((prev) => (prev ? { ...prev, ...patch } : prev)); };
  const needsVenue = usesLocation(form.rule);

  const useCurrentLocation = () => {
    if (!navigator.geolocation) { setError('This browser cannot provide a location.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        set({ latitude: pos.coords.latitude.toFixed(5), longitude: pos.coords.longitude.toFixed(5) });
      },
      () => { setLocating(false); setError('Could not get your location. Enter the coordinates by hand.'); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const save = async () => {
    const built = buildPolicy(form);
    if (!built.ok) { setError(built.message); return; }
    setError('');
    try {
      setSaving(true);
      const res = await apiRequest('PUT', '/api/admin/join-policy', built.policy);
      setForm(toJoinPolicyForm(await res.json()));
      toast({ title: 'Joining rule saved', description: 'It applies to new sign-ups immediately.' });
    } catch (e) {
      setError(describeSaveError(e instanceof Error ? e.message : undefined));
    } finally {
      setSaving(false);
    }
  };

  const radius = parseNumber(form.radiusMeters);
  const venue = form.venueName.trim() || 'your venue';

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-6">
        <fieldset className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
          <legend id="join-rule-legend" className="float-left w-full font-medium text-lg">Who can join</legend>
          <RadioGroup aria-labelledby="join-rule-legend" value={form.rule} onValueChange={(v) => set({ rule: v as JoinRule })} className="flex flex-col gap-4">
            {RULE_OPTIONS.map((o) => (
              <div key={o.value} className="flex items-start gap-3">
                <RadioGroupItem value={o.value} id={`join-rule-${o.value}`} className="mt-1" data-testid={`radio-join-rule-${o.value}`} />
                <Label htmlFor={`join-rule-${o.value}`} className="flex cursor-pointer flex-col gap-0.5 font-normal">
                  <span className="text-[15px] font-medium text-foreground">{o.title}</span>
                  <span className="text-[13px] leading-snug text-muted-foreground">{o.help}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>

        {needsVenue && (
          <fieldset className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
            <legend className="float-left w-full font-medium text-lg">Your venue</legend>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="venue-name">Name shown to newcomers</Label>
              <Input id="venue-name" value={form.venueName} maxLength={60} onChange={(e) => set({ venueName: e.target.value })} data-testid="input-venue-name" />
            </div>
            <div className="grid items-end gap-4 [grid-template-columns:repeat(auto-fit,minmax(11rem,1fr))]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="venue-lat">Latitude</Label>
                <Input id="venue-lat" inputMode="decimal" value={form.latitude} onChange={(e) => set({ latitude: e.target.value })} className="font-mono" data-testid="input-venue-latitude" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="venue-lng">Longitude</Label>
                <Input id="venue-lng" inputMode="decimal" value={form.longitude} onChange={(e) => set({ longitude: e.target.value })} className="font-mono" data-testid="input-venue-longitude" />
              </div>
              <Button type="button" variant="outline" onClick={useCurrentLocation} disabled={locating} className="gap-2" data-testid="button-venue-use-location">
                {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />} Use where I am now
              </Button>
            </div>
            <div className="flex max-w-xs flex-col gap-1.5">
              <Label htmlFor="venue-radius">Counts as nearby within</Label>
              <div className="flex items-center gap-2">
                <Input id="venue-radius" inputMode="numeric" value={form.radiusMeters} onChange={(e) => set({ radiusMeters: e.target.value })} className="font-mono" aria-describedby="venue-radius-help" data-testid="input-venue-radius" />
                <span className="text-[15px] text-muted-foreground">metres</span>
              </div>
              <p id="venue-radius-help" className="text-[13px] text-muted-foreground">Between 200 m and 100 km. Phones are not accurate enough for less.</p>
            </div>
          </fieldset>
        )}

        {error && <p className="text-sm text-destructive" role="alert" data-testid="text-joining-error">{error}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={saving} data-testid="button-save-joining">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save joining rule'}
          </Button>
          <span className="text-[13px] text-muted-foreground">Applies immediately. Existing members are not affected.</span>
        </div>
      </div>

      <aside className="flex min-w-0 flex-[1_1_18rem] flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">what newcomers see</div>
          {needsVenue && form.venueName.trim() && (
            <h3 className="font-display text-lg leading-tight text-foreground">Join {form.venueName.trim()}</h3>
          )}
          {form.rule === 'open' && <p className="text-sm text-muted-foreground">Nothing extra. Anyone can sign up.</p>}
          {usesLocation(form.rule) && (
            <p className="text-sm text-muted-foreground">
              "I'm here": within {radius === null ? '…' : formatRadius(radius)} of {venue}.
            </p>
          )}
          {usesCode(form.rule) && <p className="text-sm text-muted-foreground">"I have a code": any unused invitation code.</p>}
        </section>
        {needsVenue && (
          <div role="note" className="flex items-start gap-2 rounded-xl border border-warn bg-warn/10 p-4">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-warn-text" aria-hidden="true" />
            <p className="text-[13px] leading-snug text-warn-text">
              A phone's location can be faked by someone determined. If it matters who gets in, use invitation codes.
              The venue's position can also be worked out by anyone, so never use a private address.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
