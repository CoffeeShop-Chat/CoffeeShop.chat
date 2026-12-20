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

export class Admission {
  private readonly recent = new Map<string, number>();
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

  snapshot(now = Date.now()) {
    this.prune(now);
    let active = this.connected.size;
    for (const id of this.recent.keys()) {
      if (!this.connected.has(id)) active++;
    }
    return {
      limit: this.limit, connected: this.connected.size, active, pending: this.pending,
      full: this.limit > 0 && active + this.pending >= this.limit,
    };
  }

  // Reserve synchronously before the first await. Release even on validation
  // errors, and count successful signups immediately, before their first poll.
  reserve(): (() => void) | null {
    if (this.limit && this.snapshot().full) return null;
    this.pending++;
    let open = true;
    return () => {
      if (open) this.pending--;
      open = false;
    };
  }
}
