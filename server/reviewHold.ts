import { sql } from "drizzle-orm";
import { db } from "./db";
import { pendingCases } from "./moderationQueue";
import { setHold, type Admission, type HoldChange, type HoldNotifier } from "./admission";

// Pause signups while reports are not being reviewed in time: admitting more
// people into a service nobody is moderating makes the backlog worse.
// A type alias, not an interface: db.execute needs an indexable row type.
export type ReviewLoad = { pending: number; overdueUrgent: number };

const DEFAULT_MAX_PENDING = 50;

// 0 turns the backlog rule off; the overdue-urgent rule always applies.
export function pendingReportLimit(raw = process.env.SIGNUP_PAUSE_PENDING_REPORTS): number {
  const text = raw?.trim();
  if (!text || !/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) return DEFAULT_MAX_PENDING;
  return Number(text);
}

export async function reviewLoad(): Promise<ReviewLoad> {
  const { rows } = await db.execute<ReviewLoad>(sql`${pendingCases}
    SELECT count(*)::int AS pending,
      count(*) FILTER (WHERE priority = 'urgent' AND deadline = 'overdue')::int AS "overdueUrgent"
    FROM pending`);
  return rows[0];
}

export function shouldHold({ pending, overdueUrgent }: ReviewLoad, maxPending: number): boolean {
  return overdueUrgent > 0 || (maxPending > 0 && pending > maxPending);
}

export function reviewDetail(change: HoldChange, { pending, overdueUrgent }: ReviewLoad): string {
  if (change === "released") {
    return `Reports waiting for review: ${pending}. No urgent report is overdue. New sign-ups are open again.`;
  }
  return `Reports waiting for review: ${pending}. Urgent reports past their 24-hour deadline: ${overdueUrgent}. ` +
    "New sign-ups are paused and reopen when these are reviewed. Signed-in users are not affected.";
}

// A failed query changes nothing: neither open a paused service nor pause an
// open one because the database hiccuped.
export async function checkReviewHold(
  admission: Admission, notify: HoldNotifier, maxPending: number,
  load: () => Promise<ReviewLoad> = reviewLoad,
): Promise<void> {
  let current: ReviewLoad;
  try {
    current = await load();
  } catch {
    console.error("[capacity] Review check failed, keeping the current state");
    return;
  }
  const on = shouldHold(current, maxPending);
  setHold(admission, "review", on, notify, () => reviewDetail(on ? "held" : "released", current));
}

export function startReviewHold(
  admission: Admission, notify: HoldNotifier, maxPending = pendingReportLimit(),
): () => void {
  const check = () => { void checkReviewHold(admission, notify, maxPending); };
  check();
  const timer = setInterval(check, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
