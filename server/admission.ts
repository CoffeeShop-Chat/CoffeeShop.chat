// Single-process signup control. Existing sessions, admin access and sign-in
// are never turned away. Keep only recent user IDs, never IPs or tokens.
const ACTIVE_MS = 120_000;

export function admissionLimit(raw = process.env.SIGNUP_ACTIVE_LIMIT): number {
  if (!raw?.trim()) return 0;
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < 1) {
    throw new Error("SIGNUP_ACTIVE_LIMIT must be a positive integer or unset");
  }
  return n;
}

// Automatic pauses (SIGNUP_PAUSE_SLOW, SIGNUP_PAUSE_REVIEW) are on unless the
// setting is exactly "off".
export function pauseEnabled(raw: string | undefined): boolean {
  return raw?.trim() !== "off";
}

// A hold closes signups for a reason other than the active-account limit:
// the server is slow, or reports are not being reviewed in time.
export type HoldName = "slow" | "review";
export type HoldChange = "held" | "released";
export type HoldNotifier = (name: HoldName, change: HoldChange, detail: string) => void;

export class Admission {
  private readonly recent = new Map<string, number>();
  private readonly held = new Set<HoldName>();
  private pending = 0;

  constructor(readonly limit: number, private readonly connected: ReadonlyMap<string, unknown>) {}

  private prune(now: number) {
    // Reinsert on touch so expiration order is also iteration order.
    for (const [id, expires] of this.recent) {
      if (expires > now) break;
      this.recent.delete(id);
    }
  }

  touch(id: string, now = Date.now()) {
    if (!this.limit) return;
    this.prune(now);
    this.recent.delete(id);
    this.recent.set(id, now + ACTIVE_MS);
  }

  // Both return whether the state changed.
  hold(name: HoldName): boolean {
    if (this.held.has(name)) return false;
    this.held.add(name);
    return true;
  }

  release(name: HoldName): boolean {
    return this.held.delete(name);
  }

  snapshot(now = Date.now()) {
    this.prune(now);
    let active = this.connected.size;
    for (const id of this.recent.keys()) {
      if (!this.connected.has(id)) active++;
    }
    return {
      limit: this.limit, connected: this.connected.size, active, pending: this.pending,
      holds: Array.from(this.held),
      full: this.held.size > 0 || (this.limit > 0 && active + this.pending >= this.limit),
    };
  }

  // Reserve synchronously before the first await. Release even on validation
  // errors, and count successful signups immediately, before their first poll.
  reserve(): (() => void) | null {
    if (this.snapshot().full) return null;
    this.pending++;
    let open = true;
    return () => {
      if (open) this.pending--;
      open = false;
    };
  }
}

// Apply a watcher's verdict. The operator is told only when the state
// changed, and a notifier failure never undoes the hold.
export function setHold(
  admission: Admission, name: HoldName, on: boolean, notify: HoldNotifier, detail: () => string,
): boolean {
  const changed = on ? admission.hold(name) : admission.release(name);
  if (!changed) return false;
  console.info(`[capacity] hold ${name} ${on ? "on" : "off"}`);
  try {
    notify(name, on ? "held" : "released", detail());
  } catch {
    console.error("[capacity] Hold alert failed");
  }
  return true;
}
