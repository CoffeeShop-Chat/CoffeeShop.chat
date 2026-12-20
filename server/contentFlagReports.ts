/**
 * Files automatic content flags into the existing admin Reports queue.
 *
 * FLAG ONLY: nothing here hides, restricts or bans. A hit becomes (or joins) a
 * pending `user_reports` row filed by SupportBot with `context_type = 'auto'`
 * and a reason like `auto: csae, link`; the flagged text is snapshotted into
 * `report_evidence` exactly like the conversation snapshot of a human report,
 * so the admin can read it even after the user deletes it.
 *
 * - One open auto report per user: further hits join it (categories merged,
 *   new evidence appended) until an admin reviews or dismisses it.
 * - The same content item (same id and same text) is captured once.
 * - At most AUTO_FLAG_DAILY_CAP evidence rows per user per 24 h, so one
 *   spammer cannot flood the queue.
 * - Account deletion: the report cascades with the reported user; evidence has
 *   no FK by design and is removed by the existing 90-day purge
 *   (`purgeExpiredReportEvidence`, orphan branch).
 *
 * Callers use `queueContentFlag`, which runs after the content is saved, never
 * delays or fails the user's request, and logs failures without content.
 */
import { enqueuePilot } from "./moderationPilot";
import { requestAlertCheck } from "./moderationAlerts";
import { randomUUID } from "crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { userReports, reportEvidence } from "@shared/schema";
import { scanText, type FlagCategory } from "./contentFlagger";
import { describeDbError } from "./pgErrors";

export type FlaggedKind = "post" | "comment" | "bio" | "text";

export interface FlagInput {
  userId: string;
  kind: FlaggedKind;
  /** The post/comment/message id; the user's own id for a bio. */
  itemId: string;
  text: string;
  createdAt?: Date;
}

export const AUTO_FLAG_DAILY_CAP = 10;
export const AUTO_REPORT_CONTEXT = "auto";
const AUTO_LOCK_NAMESPACE = 84720; // pg_advisory_xact_lock(int4, int4) space for per-user auto-flag locks

function reasonFor(categories: Iterable<string>): string {
  return `auto: ${Array.from(categories).join(", ")}`;
}

function categoriesFrom(reasons: string[]): string[] {
  const auto = reasons.find((r) => r.startsWith("auto:"));
  if (!auto) return [];
  return auto.slice("auto:".length).split(",").map((s) => s.trim()).filter(Boolean);
}

const CATEGORY_ORDER: FlagCategory[] = [
  "csae", "direct_threat", "sexual_solicitation", "contact_or_offplatform", "link", "scam", "harassment_slur",
];

function mergeCategories(existing: string[], added: string[]): string[] {
  const all = new Set([...existing, ...added]);
  const known = CATEGORY_ORDER.filter((c) => all.has(c));
  const unknown = Array.from(all).filter((c) => !CATEGORY_ORDER.includes(c as FlagCategory));
  return [...known, ...unknown];
}

/**
 * Scan and, on a hit, file or extend the user's open auto report.
 * Resolves to what happened; throws only on a database error.
 */
export async function flagContent(input: FlagInput): Promise<"flagged" | "clean" | "skipped"> {
  const result = scanText(input.text);
  if (!result) return "clean";

  if (await storage.isBotUser(input.userId)) return "skipped";
  const reporter = await storage.getBotUser("supportbot");
  if (!reporter) {
    console.warn("[contentFlagger] SupportBot missing; automatic flag not filed");
    return "skipped";
  }

  return db.transaction(async (tx): Promise<"flagged"> => {
    // Serialise flags for one user so two hits at once cannot open two reports.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${AUTO_LOCK_NAMESPACE}, hashtext(${input.userId}))`);

    const [open] = await tx.select().from(userReports).where(and(
      eq(userReports.reporterId, reporter.id),
      eq(userReports.reportedUserId, input.userId),
      eq(userReports.contextType, AUTO_REPORT_CONTEXT),
      eq(userReports.status, "pending"),
      sql`${userReports.reasons}->>0 LIKE 'auto:%'`,
    )).limit(1);

    let reportId: string;
    if (open) {
      reportId = open.id;
      const merged = mergeCategories(categoriesFrom(open.reasons), result.categories);
      const others = open.reasons.filter((r) => !r.startsWith("auto:"));
      await tx.update(userReports)
        .set({ reasons: [reasonFor(merged), ...others] })
        .where(eq(userReports.id, open.id));
    } else {
      reportId = randomUUID();
      await tx.insert(userReports).values({
        id: reportId,
        reporterId: reporter.id,
        reportedUserId: input.userId,
        reasons: [reasonFor(result.categories)],
        customReason: "Filed automatically by the content flagger. Nobody reported this; please review the captured text.",
        reportTimestamp: new Date(),
        contextType: AUTO_REPORT_CONTEXT,
      });
    }

    // Same item with the same text already captured for this report → nothing new.
    const [dupe] = await tx.select({ id: reportEvidence.id }).from(reportEvidence).where(and(
      eq(reportEvidence.reportId, reportId),
      eq(reportEvidence.messageId, input.itemId),
      eq(reportEvidence.content, input.text),
    )).limit(1);
    if (dupe) return "flagged";

    // Daily cap on captured items per user, across all of their auto reports.
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` })
      .from(reportEvidence)
      .innerJoin(userReports, eq(userReports.id, reportEvidence.reportId))
      .where(and(
        eq(userReports.reporterId, reporter.id),
        eq(userReports.reportedUserId, input.userId),
        eq(userReports.contextType, AUTO_REPORT_CONTEXT),
        sql`${userReports.reasons}->>0 LIKE 'auto:%'`,
        gt(reportEvidence.capturedAt, since),
      ));
    if (n >= AUTO_FLAG_DAILY_CAP) return "flagged";

    await tx.insert(reportEvidence).values({
      id: randomUUID(),
      reportId,
      messageId: input.itemId,
      senderId: input.userId,
      content: input.text,
      messageType: input.kind,
      messageCreatedAt: input.createdAt ?? new Date(),
    });
    return "flagged";
  });
}

const pending = new Set<Promise<unknown>>();

/**
 * Fire-and-forget flagging for request handlers: call after the content is
 * saved. Never throws, never delays the response; errors are logged without
 * the text or any query parameters.
 */
export function queueContentFlag(input: FlagInput): void {
  // Cheap pure check first so clean content costs no database work at all.
  if (!scanText(input.text)) return;
  const p = flagContent(input)
    .then(status => { if (status === "flagged") requestAlertCheck(); })
    .catch((error) => {
      console.error("[contentFlagger] could not file an automatic flag", { kind: input.kind, ...describeDbError(error) });
    })
    .finally(() => { pending.delete(p); });
  pending.add(p);
}

// Only offer DMs outside the automatic flag path to the opt-in pilot.
function sampleMessage(id: string) {
  if (process.env.MODERATION_AI_PILOT !== "1") return;
  const work = enqueuePilot(id)
    .catch(() => { console.warn("[moderation] Pilot sampling unavailable"); })
    .finally(() => { pending.delete(work); });
  pending.add(work);
}

/**
 * Rule flags cover first contact unless the other person has replied.
 * Child exploitation and direct threats are flagged in any conversation.
 */
export function queueMessageFlag(input: FlagInput & { receiverId: string }): void {
  const result = scanText(input.text);
  if (!result) return sampleMessage(input.itemId);
  const { receiverId, ...flag } = input;
  if (result.categories.includes("csae") || result.categories.includes("direct_threat")) {
    queueContentFlag(flag);
    return;
  }
  const p = storage.hasEverMessaged(receiverId, input.userId)
    .then((replied) => { if (!replied) queueContentFlag(flag); else sampleMessage(input.itemId); })
    .catch((error) => {
      console.error("[contentFlagger] could not check the conversation", describeDbError(error));
    })
    .finally(() => { pending.delete(p); });
  pending.add(p);
}

/** Tests: wait until every queued flag has been written. */
export async function waitForPendingFlags(): Promise<void> {
  while (pending.size > 0) {
    await Promise.allSettled(Array.from(pending));
  }
}
