import type { User } from "@shared/schema";

/**
 * A few seconds of in-process memory for `storage.getUserBySessionToken`
 * (load test 2026-12-16: every request re-read the session and user row).
 *
 * Correctness rules:
 * - Every write to a `users` row or a session goes through storage, and each
 *   of those calls `invalidateUser` / `invalidateToken` (see storage.ts and
 *   beanLedger.ts). Nothing else may write those tables at run time.
 * - A load that began before an invalidation of its user or token is never
 *   stored, so a request racing a logout, a ban, an update or a deletion
 *   cannot put the old row back (`beginLoad` → `set`).
 * - A cached entry never outlives the session's own expiry.
 * - Bans are not cached: authenticateSession checks them on every request.
 *
 * One process only. With several app processes this would need a shared
 * invalidation channel (or the TTL set to 0).
 */

const DEFAULT_TTL_MS = 5000;
const MAX_TTL_MS = 60_000;
/** Invalidations are remembered at least this long, longer than any load can take. */
const INVALIDATION_MEMORY_MS = 120_000;

/** `SESSION_CACHE_TTL_MS`: 0 switches the cache off; junk keeps the default. */
export function sessionCacheTtlMs(raw: string | undefined = process.env.SESSION_CACHE_TTL_MS): number {
  const value = (raw ?? "").trim();
  if (!/^\d+$/.test(value)) return DEFAULT_TTL_MS;
  const n = Number(value);
  return n <= MAX_TTL_MS ? n : DEFAULT_TTL_MS;
}

interface Entry {
  user: User;
  cachedUntil: number;
  sessionExpiresAt: number;
}

export class SessionCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, Entry>();
  private readonly tokensByUser = new Map<string, Set<string>>();
  private readonly userInvalidatedAt = new Map<string, number>();
  private readonly tokenInvalidatedAt = new Map<string, number>();
  private lastPrune = 0;

  constructor(opts: { ttlMs: number; maxEntries: number; now?: () => number }) {
    this.ttlMs = opts.ttlMs;
    this.maxEntries = opts.maxEntries;
    this.now = opts.now ?? Date.now;
  }

  /** Call before reading the database; pass the result to `set`. */
  beginLoad(): number {
    return this.now();
  }

  get(token: string): User | undefined {
    const entry = this.entries.get(token);
    if (!entry) return undefined;
    const now = this.now();
    if (now >= entry.cachedUntil || now >= entry.sessionExpiresAt) {
      this.remove(token);
      return undefined;
    }
    // A copy: routes treat req.user as theirs, and one request must never
    // change what another request sees.
    return { ...entry.user };
  }

  set(token: string, user: User, sessionExpiresAt: number, loadStartedAt: number): void {
    if (this.ttlMs <= 0) return;
    const userInv = this.userInvalidatedAt.get(user.id);
    const tokenInv = this.tokenInvalidatedAt.get(token);
    if ((userInv !== undefined && userInv >= loadStartedAt) || (tokenInv !== undefined && tokenInv >= loadStartedAt)) {
      return; // something changed while this row was being read
    }
    this.remove(token);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
    this.entries.set(token, { user: { ...user }, cachedUntil: this.now() + this.ttlMs, sessionExpiresAt });
    let tokens = this.tokensByUser.get(user.id);
    if (!tokens) this.tokensByUser.set(user.id, (tokens = new Set()));
    tokens.add(token);
    this.prune();
  }

  invalidateUser(userId: string): void {
    this.userInvalidatedAt.set(userId, this.now());
    const tokens = this.tokensByUser.get(userId);
    if (tokens) for (const t of Array.from(tokens)) this.remove(t);
    this.prune();
  }

  invalidateToken(token: string): void {
    this.tokenInvalidatedAt.set(token, this.now());
    this.remove(token);
    this.prune();
  }

  clear(): void {
    this.entries.clear();
    this.tokensByUser.clear();
  }

  size(): number {
    return this.entries.size;
  }

  private remove(token: string): void {
    const entry = this.entries.get(token);
    if (!entry) return;
    this.entries.delete(token);
    const tokens = this.tokensByUser.get(entry.user.id);
    if (tokens) {
      tokens.delete(token);
      if (tokens.size === 0) this.tokensByUser.delete(entry.user.id);
    }
  }

  /** Forget invalidation records old enough that no load can still be running. */
  private prune(): void {
    const now = this.now();
    if (now - this.lastPrune < 10_000) return;
    this.lastPrune = now;
    const cutoff = now - INVALIDATION_MEMORY_MS;
    for (const [k, at] of Array.from(this.userInvalidatedAt)) if (at < cutoff) this.userInvalidatedAt.delete(k);
    for (const [k, at] of Array.from(this.tokenInvalidatedAt)) if (at < cutoff) this.tokenInvalidatedAt.delete(k);
  }
}

export const sessionCache = new SessionCache({ ttlMs: sessionCacheTtlMs(), maxEntries: 10_000 });
