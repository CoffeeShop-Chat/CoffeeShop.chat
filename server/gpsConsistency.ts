import { distanceMeters } from './joinPolicy';

type Fix = { latitude?: number | null; longitude?: number | null; city?: string | null };
type Point = { latitude: number; longitude: number };
const device = (fix: Fix): fix is Point =>
  !fix.city && typeof fix.latitude === 'number' && typeof fix.longitude === 'number';

// A short retry window catches grossly inconsistent consecutive device fixes.
// No raw fix, historical coordinate, IP or venue proof is stored here. A city
// selection is a virtual visit, never evidence that the person travelled.
const WINDOW_MS = 60_000;
const MAX_ACCOUNTS = 10_000;
export class GpsConsistency {
  private readonly until = new Map<string, number>();

  private prune(now: number) {
    for (const [id, expiry] of this.until) {
      if (expiry > now) break;
      this.until.delete(id);
    }
  }

  record(id: string, fix: Fix, now = Date.now()) {
    this.prune(now);
    this.until.delete(id);
    if (!device(fix)) return;
    if (this.until.size >= MAX_ACCOUNTS) this.until.delete(this.until.keys().next().value!);
    this.until.set(id, now + WINDOW_MS);
  }

  retrySeconds(id: string, previous: Fix, next: Fix, now = Date.now()) {
    this.prune(now);
    const expiry = this.until.get(id);
    if (!expiry || !device(previous) || !device(next)) return 0;
    if (distanceMeters(previous, next) < 500_000) return 0;
    return Math.ceil((expiry - now) / 1000);
  }

  forget(id: string) { this.until.delete(id); }
}
