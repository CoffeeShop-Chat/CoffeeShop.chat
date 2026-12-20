import { COUNTRIES, LOCATIONS } from '../shared/constants';

const GRACE_MS = 120_000;
type Profile = { id: string; city: string | null; country: string | null };
export const cities = COUNTRIES.flatMap(country =>
  LOCATIONS[country].map(city => ({ country, city, key: country + '/' + city })));
const keys = new Set(cities.map(c => c.key));

export function cityKey(country: unknown, city: unknown): string | null {
  if (typeof country !== 'string' || typeof city !== 'string') return null;
  const key = country + '/' + city;
  return keys.has(key) && !country.includes('/') && !city.includes('/') ? key : null;
}

// One application process, like Admission. A stored city identifies manual mode,
// even for older clients that supplied its coordinates as well. Only an active
// city visit holds a slot. Settings persist, leases are renewed on reconnect.
export class CityCapacity {
  private readonly buckets = new Map(cities.map(c => [c.key, {
    limit: null as number | null, active: new Map<string, number>(), pending: 0, refused: 0,
  }]));
  private readonly byAccount = new Map<string, string>();
  private nextSweep = 0;
  private readonly moving = new Set<string>();

  constructor(private readonly connected: ReadonlyMap<string, unknown>, private readonly now = Date.now) {}

  configure(key: string, limit: number | null) {
    const bucket = this.buckets.get(key);
    if (!bucket || (limit !== null && (!Number.isSafeInteger(limit) || limit < 0))) {
      throw new Error('Invalid city capacity');
    }
    bucket.limit = limit;
  }

  private prune(key: string) {
    const active = this.buckets.get(key)!.active;
    const now = this.now();
    for (const [id, until] of active) {
      if (until <= now && !this.moving.has(id) && !this.connected.has(id)) this.release(id);
    }
  }

  disconnect(id: string) {
    const key = this.byAccount.get(id);
    if (key) this.buckets.get(key)!.active.set(id, this.now() + GRACE_MS);
  }

  private expireIdle(id: string) {
    const key = this.byAccount.get(id);
    if (key && !this.connected.has(id) && this.buckets.get(key)!.active.get(id)! <= this.now()) {
      this.release(id);
    }
  }

  release(id: string) {
    const old = this.byAccount.get(id);
    if (old) this.buckets.get(old)!.active.delete(id);
    this.byAccount.delete(id);
  }

  // Synchronously hold the destination BEFORE the asynchronous write. Keep the
  // prior lease until commit and never count retries by the same account twice.
  reserve(key: string | null, id?: string) {
    const now = this.now();
    if (now >= this.nextSweep) {
      for (const name of this.buckets.keys()) this.prune(name);
      this.nextSweep = now + 30_000;
    }
    if (id && this.moving.has(id)) return 'busy' as const;
    if (id) this.expireIdle(id);
    const bucket = key ? this.buckets.get(key) : undefined;
    if (key && !bucket) throw new Error('Unknown city');
    const add = bucket && !(id && bucket.active.has(id));
    if (add && bucket.limit !== null) {
      if (bucket.active.size + bucket.pending >= bucket.limit) this.prune(key!);
      if (bucket.active.size + bucket.pending >= bucket.limit) {
        bucket.refused++;
        return 'full' as const;
      }
    }
    if (add) bucket.pending++;
    if (id) this.moving.add(id);
    let open = true;
    return (committedId?: string) => {
      if (!open) return;
      open = false;
      if (id) this.moving.delete(id);
      if (add) bucket.pending--;
      if (committedId) {
        this.release(committedId);
        if (bucket && key) {
          bucket.active.set(committedId, this.now() + GRACE_MS);
          this.byAccount.set(committedId, key);
        }
      }
    };
  }

  visit(user: Profile) {
    if (this.moving.has(user.id)) return 'busy';
    const key = cityKey(user.country, user.city);
    if (!key) return 'ok';
    this.expireIdle(user.id);
    const current = this.byAccount.get(user.id);
    if (current && current !== key) return 'busy'; // older request during a switch
    if (current) {
      this.buckets.get(key)!.active.set(user.id, this.now() + GRACE_MS);
      return 'ok';
    }
    const finish = this.reserve(key, user.id);
    if (typeof finish !== 'function') return finish;
    finish(user.id);
    return 'ok';
  }

  snapshot() {
    return cities.map(({key, country, city}) => {
      this.prune(key);
      const { limit, active, pending, refused } = this.buckets.get(key)!;
      return { country, city, limit, active: active.size, pending, refused };
    });
  }
}
