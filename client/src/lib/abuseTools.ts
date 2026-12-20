/**
 * Pure helpers for the admin spam-wave tools: the "Accounts from this network"
 * panel, bulk ban and network bans (components/admin/SameNetworkPanel.tsx,
 * BulkBanDialog.tsx, BlockNetworkDialog.tsx, BlockedNetworks.tsx). No React,
 * no fetch — pinned by tests/unit/abuseTools.test.ts.
 */

/** The server's limit for one bulk ban (POST /api/admin/users/bulk-ban). */
export const BULK_BAN_MAX = 200;

export type DurationPresetId = '1d' | '3d' | '1w' | '30d';
export type DurationChoice = DurationPresetId | 'custom';

export const DURATION_PRESETS: ReadonlyArray<{ id: DurationPresetId; label: string; days: number }> = [
  { id: '1d', label: '1 day', days: 1 },
  { id: '3d', label: '3 days', days: 3 },
  { id: '1w', label: '1 week', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
];

/** Days for a network block, or null when a custom value is not a whole number from 1 to 365. */
export function blockDays(choice: DurationChoice, custom: string): number | null {
  if (choice !== 'custom') {
    return DURATION_PRESETS.find(p => p.id === choice)?.days ?? null;
  }
  const value = custom.trim();
  if (!/^\d+$/.test(value)) return null;
  const days = Number(value);
  return days >= 1 && days <= 365 ? days : null;
}

export function blockEndsAt(days: number, now: Date = new Date()): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

export function durationLabel(days: number): string {
  if (days === 7) return '1 week';
  return days === 1 ? '1 day' : `${days} days`;
}

/** The first five usernames for a confirm dialog, and how many more there are. */
export function usernamePreview(names: string[], max = 5): { shown: string[]; more: number } {
  return { shown: names.slice(0, max), more: Math.max(0, names.length - max) };
}

export function bulkBanResultText(result: { banned: number; skipped: number }): string {
  return result.skipped > 0
    ? `Banned ${result.banned} · skipped ${result.skipped}`
    : `Banned ${result.banned}`;
}

/** Adds or removes one id; never grows past BULK_BAN_MAX. */
export function toggleSelection(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) {
    next.delete(id);
  } else if (next.size < BULK_BAN_MAX) {
    next.add(id);
  }
  return next;
}

/** Adds ids in order until BULK_BAN_MAX is reached. */
export function selectAllUpTo(selected: ReadonlySet<string>, ids: string[]): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (next.size >= BULK_BAN_MAX) break;
    next.add(id);
  }
  return next;
}

/** "20 min ago", "3 h ago", "2 days ago", "in 6 days" — short, for admin tables. */
export function relativeTime(when: Date, now: Date = new Date()): string {
  const diff = when.getTime() - now.getTime();
  const future = diff > 0;
  const seconds = Math.round(Math.abs(diff) / 1000);
  let text: string;
  if (seconds < 60) {
    return future ? 'in under a minute' : 'just now';
  } else if (seconds < 3600) {
    text = `${Math.round(seconds / 60)} min`;
  } else if (seconds < 86400) {
    text = `${Math.round(seconds / 3600)} h`;
  } else {
    const days = Math.round(seconds / 86400);
    text = days === 1 ? '1 day' : `${days} days`;
  }
  return future ? `in ${text}` : `${text} ago`;
}

/** An absolute date and time for "blocks new sign-ups until …". */
export function formatDateTime(when: Date): string {
  return when.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
