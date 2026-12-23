import { setHold, type Admission, type HoldChange, type HoldNotifier } from "./admission";

// Pause signups while the server is slow or failing. Pure: fed one sample a
// minute by capacityMetrics, no clock and no I/O of its own.
const SLOW_P95_MS = 1000;
const FAILED_SHARE = 0.01;
const MIN_REQUESTS = 20;
const TRIP_MINUTES = 2;
const CLEAR_MINUTES = 10;

export interface MinuteSample { requests: number; failed: number; p95ms: number | null }

// A quiet minute is never bad: one failed request out of three proves nothing.
export function badMinute({ requests, failed, p95ms }: MinuteSample): boolean {
  if (requests < MIN_REQUESTS) return false;
  return (p95ms ?? 0) > SLOW_P95_MS || failed / requests > FAILED_SHARE;
}

export class SlowWatch {
  private held = false;
  // Bad minutes in a row while open, good minutes in a row while held.
  private run = 0;

  minute(sample: MinuteSample): HoldChange | null {
    if (badMinute(sample) === this.held) {
      this.run = 0;
      return null;
    }
    this.run++;
    if (this.run < (this.held ? CLEAR_MINUTES : TRIP_MINUTES)) return null;
    this.held = !this.held;
    this.run = 0;
    return this.held ? "held" : "released";
  }
}

export function slowDetail(change: HoldChange, { requests, failed, p95ms }: MinuteSample): string {
  if (change === "released") {
    return "The server has been stable for ten minutes. New sign-ups are open again.";
  }
  const share = requests ? (failed / requests * 100).toFixed(1) : "0.0";
  return `In the last minute, 95% of ${requests} requests finished within ${p95ms ?? 0} ms and ${share}% failed. ` +
    "New sign-ups are paused and reopen after ten stable minutes. Signed-in users are not affected.";
}

export function applySlowMinute(
  watch: SlowWatch, admission: Admission, sample: MinuteSample, notify: HoldNotifier,
): void {
  const change = watch.minute(sample);
  if (change) setHold(admission, "slow", change === "held", notify, () => slowDetail(change, sample));
}
