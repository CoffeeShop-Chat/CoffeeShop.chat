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
import { and, desc, eq, gt, ne, or, sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { messages, userReports, reportEvidence } from "@shared/schema";
import { FLAG_CATEGORIES, normalizeForScan, scanText, type FlagCategory } from "./contentFlagger";
import { abuseMaterialInContext, advanceAfterMinorAge, namesAbuseMaterial, advanceTerm, saysUnder18, wantTerm } from "./minorContactRules";
import { describeDbError } from "./pgErrors";

export type FlaggedKind = "post" | "comment" | "bio" | "text";

export interface FlagInput {
  userId: string;
  kind: FlaggedKind;
  /** The post/comment/message id; the user's own id for a bio. */
  itemId: string;
  text: string;
  createdAt?: Date;
  /** Categories found by a rule that needs more than this text (added to scanText's). */
  categories?: FlagCategory[];
  /** Other messages the reviewer needs to see, captured before this one. */
  context?: { itemId: string; senderId: string; text: string; createdAt: Date }[];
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

const CATEGORY_ORDER: readonly FlagCategory[] = FLAG_CATEGORIES;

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
  const categories = mergeCategories(scanText(input.text)?.categories ?? [], input.categories ?? []);
  if (categories.length === 0) return "clean";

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
      const merged = mergeCategories(categoriesFrom(open.reasons), categories);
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
        reasons: [reasonFor(categories)],
        customReason: "Filed automatically by the content flagger. Nobody reported this; please review the captured text.",
        reportTimestamp: new Date(),
        contextType: AUTO_REPORT_CONTEXT,
      });
    }

    const items = [
      ...(input.context ?? []).map((c) => ({ ...c, kind: "text" as FlaggedKind })),
      { itemId: input.itemId, senderId: input.userId, text: input.text, createdAt: input.createdAt ?? new Date(), kind: input.kind },
    ];
    for (const item of items) {
      // Same item with the same text already captured for this report → nothing new.
      const [dupe] = await tx.select({ id: reportEvidence.id }).from(reportEvidence).where(and(
        eq(reportEvidence.reportId, reportId),
        eq(reportEvidence.messageId, item.itemId),
        eq(reportEvidence.content, item.text),
      )).limit(1);
      if (dupe) continue;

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
      if (n >= AUTO_FLAG_DAILY_CAP) break;

      await tx.insert(reportEvidence).values({
        id: randomUUID(),
        reportId,
        messageId: item.itemId,
        senderId: item.senderId,
        content: item.text,
        messageType: item.kind,
        messageCreatedAt: item.createdAt,
      });
    }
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
  if (!input.categories?.length && !scanText(input.text)) return;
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
  const plain = normalizeForScan(input.text).plain;
  // Only a possible advance (romance, secrecy, meeting, another app, private
  // photos) or a possible request costs a look at the conversation.
  if (plain && (advanceTerm(plain) || wantTerm(plain))) {
    const p = flagMinorContact(input, plain)
      .then((flagged) => { if (!flagged) routeMessageFlag(input); })
      .catch((error) => {
        console.error("[contentFlagger] could not check the conversation", describeDbError(error));
        routeMessageFlag(input);
      })
      .finally(() => { pending.delete(p); });
    pending.add(p);
    return;
  }
  routeMessageFlag(input);
}

/** The conversation just before a message: at most 4 texts from the last 30 minutes, oldest first. */
async function recentConversation(sender: string, peer: string, excludeId: string) {
  const rows = await db
    .select({ id: messages.id, content: messages.content, senderId: messages.senderId, createdAt: messages.createdAt })
    .from(messages)
    .where(and(
      gt(messages.createdAt, new Date(Date.now() - 30 * 60_000)),
      ne(messages.id, excludeId),
      eq(messages.messageType, "text"),
      or(
        and(eq(messages.senderId, sender), eq(messages.receiverId, peer)),
        and(eq(messages.senderId, peer), eq(messages.receiverId, sender)),
      ),
    ))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(4);
  return rows.reverse();
}

/**
 * The conversation rules of minorContactRules.ts: an advance right after the
 * other person said they are under 18, or a request for abuse material split
 * over two of the sender's messages. Files a csae flag in any conversation,
 * with the age message or the earlier half captured as evidence. Resolves
 * false when neither rule applies.
 */
async function flagMinorContact(input: FlagInput & { receiverId: string }, plain: string): Promise<boolean> {
  const recent = (await recentConversation(input.userId, input.receiverId, input.itemId))
    .map((m) => ({ ...m, plain: normalizeForScan(m.content).plain }));
  const turns = recent.map((m) => ({ own: m.senderId === input.userId, plain: m.plain }));
  const advance = advanceAfterMinorAge(plain, turns);
  const request = !advance && abuseMaterialInContext(plain, turns);
  if (!advance && !request) return false;
  const { receiverId: _receiver, ...flag } = input;
  const evidence = advance
    ? recent.filter((m) => m.senderId !== input.userId && saysUnder18(m.plain))
    : recent.filter((m) => m.senderId === input.userId).slice(-2).filter((m) => namesAbuseMaterial(m.plain));
  queueContentFlag({
    ...flag,
    categories: ["csae"],
    context: evidence.map((m) => ({ itemId: m.id, senderId: m.senderId, text: m.content, createdAt: m.createdAt ?? new Date() })),
  });
  return true;
}

function routeMessageFlag(input: FlagInput & { receiverId: string }): void {
  const { receiverId, ...flag } = input;
  // Found by checkOutreach, which has looked at the conversation already.
  if (input.categories?.length) return queueContentFlag(flag);
  const result = scanText(input.text);
  if (!result) return sampleMessage(input.itemId);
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
