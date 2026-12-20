import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  adminActionLogs,
  moderationPilotJobs,
  moderationPilotReviews,
  reportEvidence,
  serverSettings,
  userReports,
} from "@shared/schema";
import {
  isFlag,
  pilotLimits,
  type PilotBucket,
  type PilotRelease,
  type PilotStatus,
} from "@shared/moderationPilot";
import type { ObservationLabel } from "@shared/moderationObservation";
import { db } from "./db";
import { localModelName, observationMode, observationVersion, predictContext } from "./localReview";
import { requestAlertCheck } from "./moderationAlerts";
import { storage } from "./storage";

const key = "moderation_pilot_release";
const lock = sql`SELECT pg_advisory_xact_lock(8472013011)`;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function configuredPilot(): PilotRelease | null {
  const model = localModelName();
  const revision = process.env.MODERATION_PILOT_REVISION ?? "";
  if (
    process.env.MODERATION_AI_PILOT !== "1" ||
    observationMode() !== "enabled" ||
    !model ||
    !/^[a-z0-9._-]{1,64}$/i.test(revision)
  )
    return null;
  // Changes to DM selection, context window or sampling require a new policy version.
  return { model, version: [observationVersion, "dm-v1", revision].join("/") };
}

const approval = z.object({ model: z.string(), version: z.string(), generation: z.string().uuid() });
async function activeRelease(connection: Transaction | typeof db) {
  const release = configuredPilot();
  if (!release) return null;
  const [setting] = await connection.select().from(serverSettings).where(eq(serverSettings.key, key));
  const result = approval.safeParse(setting?.value);
  if (!result.success || result.data.version !== release.version || result.data.model !== release.model)
    return null;
  return result.data;
}

// Require explicit operator admission of each configured release. Even a
// stop/start of the same release invalidates outstanding work.
export async function setPilot(release: PilotRelease | null, adminId: string, ipAddress?: string) {
  const configured = configuredPilot();
  if (release && (release.model !== configured?.model || release.version !== configured.version))
    return false;
  await db.transaction(async (tx) => {
    await tx.execute(lock);
    const setting = {
      key,
      value: release ? { ...release, generation: randomUUID() } : false,
      updatedBy: adminId,
      updatedAt: new Date(),
    };
    await tx
      .insert(serverSettings)
      .values(setting)
      .onConflictDoUpdate({ target: serverSettings.key, set: setting });
    await tx.execute(sql`UPDATE moderation_pilot_jobs SET state='expired',message_id=NULL
      WHERE state IN ('queued','running')`);
    await tx.insert(adminActionLogs).values({
      adminId,
      ipAddress,
      action: release ? "start_pilot" : "stop_pilot",
      targetType: "server_settings",
      targetId: "00000000-0000-0000-0000-000000000000",
      details: { release },
    });
  });
  return true;
}

// Uniform server-generated UUID bits. The blind check draw uses disjoint
// random bits and does not depend on a word list, reporter or score.
function selected(hex: string, percent: number) {
  return parseInt(hex, 16) < (65536 * percent) / 100;
}

export async function enqueuePilot(messageId: string) {
  if (!configuredPilot() || !selected(messageId.slice(0, 4), pilotLimits.percent)) return;
  await db.transaction(async (tx) => {
    // Drop samples under contention. Delivery never waits on this work.
    const {
      rows: [{ acquired }],
    } = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(8472013011) AS acquired`
    );
    if (!acquired) return;
    const release = await activeRelease(tx);
    if (!release) return;
    await tx.execute(sql`
      INSERT INTO moderation_pilot_jobs (message_id,generation)
      SELECT m.id,${release.generation} FROM messages m
      WHERE m.id=${messageId} AND m.message_type='text' AND m.sender_id<>m.receiver_id
        AND m.created_at > (now() AT TIME ZONE 'UTC')-interval '1 minute'
        AND NOT EXISTS (SELECT 1 FROM bot_users b WHERE b.user_id IN (m.sender_id,m.receiver_id))
        AND (SELECT count(*) FROM moderation_pilot_jobs WHERE created_at>now()-interval '1 day') < ${pilotLimits.jobs}
        AND (SELECT count(*) FROM moderation_pilot_jobs WHERE state='queued' AND message_id IS NOT NULL AND created_at>now()-interval '10 minutes') < 30
        AND NOT EXISTS (SELECT 1 FROM user_reports r WHERE r.context_type='pilot'
          AND r.reported_user_id=m.sender_id AND (r.status='pending' OR r.report_timestamp>(now() AT TIME ZONE 'UTC')-interval '1 day'))
      ON CONFLICT DO NOTHING`);
  });
}

type Turn = { id: string; sender: string; content: string; sent: string | Date };
async function context(connection: Transaction | typeof db, messageId: string) {
  const { rows } = await connection.execute<Turn>(sql`
    SELECT m.id,m.sender_id AS sender,left(m.content,600) AS content,m.created_at AT TIME ZONE 'UTC' AS sent
    FROM messages t JOIN messages m ON (
      (m.sender_id=t.sender_id AND m.receiver_id=t.receiver_id) OR
      (m.sender_id=t.receiver_id AND m.receiver_id=t.sender_id))
    WHERE t.id=${messageId} AND t.message_type='text' AND m.message_type='text'
      AND (m.id=t.id OR m.created_at < t.created_at)
      AND m.created_at >= t.created_at-interval '30 minutes'
      AND NOT EXISTS (SELECT 1 FROM bot_users b WHERE b.user_id IN (t.sender_id,t.receiver_id))
    ORDER BY m.created_at DESC, m.id DESC LIMIT 5`);
  return rows.reverse();
}

async function fileReview(
  messageId: string,
  generation: string,
  turns: Turn[],
  prediction: ObservationLabel
) {
  const flag = isFlag(prediction);
  if (!flag && !selected(messageId.slice(-4), pilotLimits.checkPercent)) return "finished";
  const bot = await storage.getBotUser("supportbot");
  if (!bot) return "failed";
  const target = turns[turns.length - 1];
  return db.transaction(async (tx) => {
    await tx.execute(lock);
    const release = await activeRelease(tx);
    if (!release || release.generation !== generation) return "expired";
    const current = await context(tx, messageId);
    if (JSON.stringify(current) !== JSON.stringify(turns)) return "expired";
    const {
      rows: [counts],
    } = await tx.execute<{ n: number; duplicate: boolean }>(sql`
      SELECT count(*) FILTER (WHERE (prediction IN ('clear','uncertain'))=${!flag})::int AS n,
             coalesce(bool_or(r.reported_user_id=${target.sender}),false) AS duplicate
      FROM moderation_pilot_reviews p JOIN user_reports r ON r.id=p.report_id
      WHERE p.created_at > now()-interval '1 day' OR r.status='pending'`);
    if (counts.duplicate || counts.n >= (flag ? pilotLimits.flags : pilotLimits.checks)) return "capped";
    const urgent = ["age", "exploitation", "threat"].includes(prediction);
    const [report] = await tx
      .insert(userReports)
      .values({
        reporterId: bot.id,
        reportedUserId: target.sender,
        contextType: "pilot",
        reasons: [urgent ? "Priority context review" : "Context review"],
        customReason:
          "Assess the sender’s conduct using the last message and recent excerpts. This may be a random check. No action has been taken.",
      })
      .returning({ id: userReports.id });
    await tx.insert(reportEvidence).values(
      turns.map((turn) => ({
        reportId: report.id,
        messageId: turn.id,
        senderId: turn.sender,
        content: turn.content,
        messageCreatedAt: new Date(turn.sent),
        messageType: "text",
      }))
    );
    await tx
      .insert(moderationPilotReviews)
      .values({ reportId: report.id, model: release.model, version: release.version, prediction });
    return urgent ? "urgent" : "finished";
  });
}

export async function processOnePilot() {
  const release = await activeRelease(db);
  if (!release) return false;
  // Claim at most once. A crashed worker's sample expires instead of
  // sharing its text again. No DB connection is held during inference.
  const {
    rows: [job],
  } = await db.execute<{ id: string }>(sql`
    WITH next AS (
      SELECT message_id FROM moderation_pilot_jobs WHERE state='queued'
        AND message_id IS NOT NULL AND generation=${release.generation} AND created_at>now()-interval '10 minutes'
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE moderation_pilot_jobs AS j SET state='running' FROM next
    WHERE j.message_id=next.message_id RETURNING j.message_id AS id`);
  if (!job) return false;
  let state = "expired";
  try {
    const turns = await context(db, job.id);
    const target = turns.at(-1);
    if (target?.id === job.id && (await activeRelease(db))?.generation === release.generation) {
      const prediction = await predictContext(
        release.model,
        turns.map((t) => ({
          speaker: t.sender === target.sender ? "reported" : "other",
          text: t.content,
        }))
      );
      state = await fileReview(job.id, release.generation, turns, prediction);
      if (state === "urgent") {
        state = "finished";
        requestAlertCheck();
      }
    }
  } catch {
    state = "failed";
  }
  await db
    .update(moderationPilotJobs)
    .set({ state })
    .where(and(eq(moderationPilotJobs.messageId, job.id), eq(moderationPilotJobs.state, "running")));
  return true;
}

export async function pilotStatus(): Promise<PilotStatus> {
  const release = configuredPilot();
  const mode = release
    ? (await activeRelease(db))
      ? "active"
      : "ready"
    : process.env.MODERATION_AI_PILOT === "1"
    ? "unconfigured"
    : "off";
  const {
    rows: [jobs],
  } = await db.execute<PilotStatus["jobs"]>(sql`
    SELECT count(*) FILTER(WHERE state IN ('queued','running') AND message_id IS NOT NULL AND created_at>now()-interval '10 minutes')::int queued,
      count(*) FILTER(WHERE state='finished')::int finished, count(*) FILTER(WHERE state='failed')::int failed,
      count(*) FILTER(WHERE state='expired' OR (state IN ('queued','running') AND (message_id IS NULL OR created_at<=now()-interval '10 minutes')))::int expired,
      count(*) FILTER(WHERE state='capped')::int capped
    FROM moderation_pilot_jobs WHERE created_at>now()-interval '1 day'`);
  const { rows } = await db.execute<PilotRelease & PilotBucket>(sql`
    SELECT model,version,category,language,prediction,count(*)::int AS count
    FROM moderation_pilot_reviews WHERE reviewed_at>now()-interval '30 days'
    GROUP BY model,version,category,language,prediction ORDER BY max(reviewed_at) DESC`);
  const {
    rows: [{ pending }],
  } = await db.execute<{ pending: number }>(
    sql`SELECT count(*)::int pending FROM moderation_pilot_reviews WHERE reviewed_at IS NULL`
  );
  const history: PilotStatus["history"] = [];
  for (const { model, version, ...bucket } of rows) {
    let group = history.find((g) => g.model === model && g.version === version);
    if (!group) {
      group = { model, version, buckets: [] };
      history.push(group);
    }
    group.buckets.push(bucket);
  }
  return { mode, release, jobs, pending, history };
}

export async function purgePilot() {
  await db.execute(sql`DELETE FROM moderation_pilot_jobs WHERE created_at <= now()-interval '1 day'`);
  await db.execute(sql`DELETE FROM moderation_pilot_reviews WHERE reviewed_at <= now()-interval '30 days'`);
}

export function startPilot() {
  const cleanup = () => purgePilot().catch(() => console.warn("[moderation] Pilot cleanup unavailable"));
  void cleanup();
  setInterval(cleanup, 3600000).unref();
  if (!configuredPilot()) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await processOnePilot();
    } catch {
      console.warn("[moderation] Pilot worker unavailable");
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(tick, 15000).unref();
}
