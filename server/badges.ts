// server/badges.ts
// Badge derivation for the trivia badge system (spec:
// docs/superpowers/specs/2026-07-06-trivia-badges-design.md). Badge status is
// computed from user_category_stats rows at READ time — never stored — so
// 30-day dormancy is just a timestamp comparison and threshold changes apply
// instantly. This module's pure functions are DB-free; getBadgesForUsers (the
// one read-path DB touch) is added alongside them.
import type { UserCategoryStats } from "@shared/schema";
import { BADGE_MIN_ANSWERS, BADGE_MIN_ACCURACY, BADGE_ACTIVE_WINDOW_MS } from "./badgeConfig";
import { storage } from "./storage";

export interface BadgeSet {
  badges: string[];           // active badge interests, primary first
  primaryBadge: string | null;
  badgeCount: number;
}

export const NO_BADGES: BadgeSet = { badges: [], primaryBadge: null, badgeCount: 0 };

export type CategoryStatFields = Pick<
  UserCategoryStats,
  "interest" | "answerCount" | "correctCount" | "lastQualifyingDuelAt"
>;

function meetsSkillBar(row: CategoryStatFields): boolean {
  return (
    row.answerCount >= BADGE_MIN_ANSWERS &&
    row.correctCount / row.answerCount >= BADGE_MIN_ACCURACY
  );
}

function isFresh(row: CategoryStatFields, now: Date): boolean {
  return now.getTime() - row.lastQualifyingDuelAt.getTime() <= BADGE_ACTIVE_WINDOW_MS;
}

/** Active badges for one user. Public surfaces only — enforces isRegistered. */
export function computeBadges(
  rows: CategoryStatFields[],
  isRegistered: boolean,
  now: Date = new Date(),
): BadgeSet {
  if (!isRegistered) return NO_BADGES;
  const active = rows.filter((r) => meetsSkillBar(r) && isFresh(r, now));
  active.sort(
    (a, b) =>
      b.correctCount - a.correctCount ||
      b.correctCount / b.answerCount - a.correctCount / a.answerCount ||
      a.interest.localeCompare(b.interest),
  );
  const badges = active.map((r) => r.interest);
  return { badges, primaryBadge: badges[0] ?? null, badgeCount: badges.length };
}

/** Per-row state for the own-progress view. Deliberately ignores registration —
 *  an anonymous user sees honest progress plus a "register to display" hint
 *  client-side (public payloads still enforce registration via computeBadges). */
export function badgeStateForRow(
  row: CategoryStatFields,
  now: Date = new Date(),
): "active" | "dormant" | "none" {
  if (!meetsSkillBar(row)) return "none";
  return isFresh(row, now) ? "active" : "dormant";
}

/** Batch badge lookup — the ONLY read-path DB touch. Fail-soft: on error, log
 *  and return an empty map so discovery/friends never 500 because of badges. */
export async function getBadgesForUsers(userIds: string[]): Promise<Map<string, BadgeSet>> {
  const map = new Map<string, BadgeSet>();
  if (userIds.length === 0) return map;
  try {
    const rows = await storage.getCategoryStatsForUsers(userIds);
    const byUser = new Map<string, { rows: CategoryStatFields[]; isRegistered: boolean }>();
    for (const r of rows) {
      const g = byUser.get(r.userId) ?? { rows: [], isRegistered: r.isRegistered };
      g.rows.push(r);
      byUser.set(r.userId, g);
    }
    const now = new Date();
    for (const [id, g] of byUser) {
      const set = computeBadges(g.rows, g.isRegistered, now);
      if (set.badgeCount > 0) map.set(id, set);
    }
  } catch (error) {
    console.error("getBadgesForUsers failed (fail-soft, returning empty):", error);
  }
  return map;
}

// ─── Write-path helpers ──────────────────────────────────────────────────────

export interface CategoryStatDelta {
  userId: string;
  interest: string;
  answers: number;
  correct: number;
}

/** Group per-answer rows (one duel) into per-(user, interest) deltas. */
export function groupCategoryDeltas(
  rows: { userId: string; interest: string; isCorrect: boolean }[],
): CategoryStatDelta[] {
  const map = new Map<string, CategoryStatDelta>();
  for (const r of rows) {
    const key = `${r.userId}:${r.interest}`;
    const d = map.get(key) ?? { userId: r.userId, interest: r.interest, answers: 0, correct: 0 };
    d.answers += 1;
    if (r.isCorrect) d.correct += 1;
    map.set(key, d);
  }
  return Array.from(map.values());
}
