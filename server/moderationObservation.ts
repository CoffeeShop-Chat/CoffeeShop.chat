import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  observationLabels,
  observationLanguages,
  type Comparison,
  type ObservationInput,
  type ObservationLabel,
  type ObservationLanguage,
  type ObservationStats,
} from "@shared/moderationObservation";
import { db } from "./db";
import {
  localModelName,
  observationMode,
  observationVersion,
  predictContext,
  type Excerpt,
} from "./localReview";

export const observationInput = z
  .object({
    judgment: z.enum(observationLabels),
    language: z.enum(observationLanguages),
  })
  .strict()
  .optional();

// Called AFTER successful human resolution only. There is no request to a
// model on the report, delivery, review or enforcement paths.
export async function recordObservation(
  kind: "user" | "post",
  id: string,
  adminId: string,
  input?: ObservationInput
) {
  const model = localModelName();
  if (!input || observationMode() !== "enabled" || !model) return;
  const table = kind === "user" ? sql`user_reports` : sql`post_reports`;
  const column = kind === "user" ? sql`user_report_id` : sql`post_report_id`;
  // User reports require opening the audited evidence view. Post evidence
  // is already rendered inline in the post queue.
  const viewed =
    kind === "user"
      ? sql`AND EXISTS (
    SELECT 1 FROM admin_action_logs a
    WHERE a.target_type='report' AND a.target_id=r.id AND a.admin_id=r.reviewed_by
      AND a.action='review_report' AND a.details->>'viewedEvidence'='true'
  )`
      : sql``;
  try {
    // Uncertain staff judgments are counted separately without sharing text.
    await db.execute(sql`
      INSERT INTO moderation_observations (${column},model,version,language,judgment,state)
      SELECT r.id, ${model}, ${observationVersion}, ${input.language}, ${input.judgment},
        ${input.judgment === "uncertain" ? "unrated" : "queued"}
      FROM ${table} r
      WHERE r.id=${id} ${kind === "user" ? sql`AND r.context_type <> 'pilot'` : sql``} AND r.status IN ('reviewed','dismissed') AND r.reviewed_by=${adminId} ${viewed}
      ON CONFLICT DO NOTHING`);
  } catch {
    // Never expose a database error or turn a committed decision into a retry.
    console.warn("[moderation] Could not record an observation");
  }
}

type Job = { id: string; attempts: number };
export async function processOneObservation() {
  const model = localModelName();
  if (!model || observationMode() !== "enabled") return false;
  // One short atomic claim. No transaction or connection stays open during
  // inference. The attempt number prevents stale workers overwriting a retry.
  const {
    rows: [job],
  } = await db.execute<Job>(sql`
    WITH candidate AS (
      SELECT id FROM moderation_observations
      WHERE state='queued' AND ready_at <= now() AND model=${model} AND version=${observationVersion}
        AND created_at > now() - interval '30 days'
      ORDER BY ready_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE moderation_observations AS o
    SET attempts=attempts+1, ready_at=now()+interval '2 minutes'
    FROM candidate WHERE o.id=candidate.id RETURNING o.id,o.attempts`);
  if (!job) return false;

  async function finish(state: "done" | "skipped" | "failed", label?: ObservationLabel) {
    await db.execute(sql`
      UPDATE moderation_observations
      SET state=${state}, prediction=${label ?? null}, completed_at=now()
      WHERE id=${job.id} AND attempts=${job.attempts} AND state='queued'`);
  }
  if (job.attempts > 3) {
    await finish("failed");
    return true;
  }
  try {
    // Only text from captured evidence. Keep labels, actions, identities,
    // notes, reasons and the live conversation out of the model input.
    // Exclude any case where a summary could already have biased a human.
    const { rows } = await db.execute<Excerpt>(sql`
      SELECT CASE WHEN o.post_report_id IS NOT NULL OR e.sender_id=u.reported_user_id
                  THEN 'reported' ELSE 'other' END AS speaker,
             left(e.content,600) AS text
      FROM moderation_observations o
      LEFT JOIN user_reports u ON u.id=o.user_report_id
      LEFT JOIN post_reports p ON p.id=o.post_report_id
      JOIN report_evidence e ON e.report_id=coalesce(u.id,p.id)
      WHERE o.id=${job.id} AND o.attempts=${job.attempts} AND o.state='queued'
        AND coalesce(u.status,p.status) IN ('reviewed','dismissed')
        AND e.message_type IN ('text','post','comment','bio') AND btrim(e.content)<>''
        AND NOT EXISTS (
          SELECT 1 FROM admin_action_logs a WHERE a.target_type='report'
            AND a.target_id=e.report_id AND a.action='request_local_summary')
      ORDER BY e.message_created_at DESC,e.message_id DESC LIMIT 20`);
    if (!rows.some((r) => r.speaker === "reported")) {
      await finish("skipped");
    } else {
      const label = await predictContext(model, rows.reverse());
      await finish("done", label);
    }
  } catch {
    // The lease doubles as backoff for timeouts, malformed responses and
    // unavailable local servers. No error bodies or transcripts are logged.
    if (job.attempts >= 3) await finish("failed");
  }
  return true;
}

function counts(): Comparison {
  return { compared: 0, agreed: 0, missed: 0, overflagged: 0, differentIssue: 0, abstained: 0 };
}

type Bucket = {
  state: string;
  judgment: ObservationLabel;
  prediction: ObservationLabel | null;
  language: ObservationLanguage;
  n: number;
  last: Date | null;
};

function compare(c: Comparison, human: ObservationLabel, predicted: ObservationLabel, n: number) {
  if (predicted === "uncertain") {
    c.abstained += n;
    return;
  }
  c.compared += n;
  if (human === predicted) c.agreed += n;
  else if (human === "clear") c.overflagged += n;
  else if (predicted === "clear") c.missed += n;
  else c.differentIssue += n;
}

export async function observationStats(model: string): Promise<ObservationStats> {
  const { rows } = await db.execute<Bucket>(sql`
    SELECT state, judgment, prediction, language, count(*)::int AS n,
           max(completed_at) FILTER (WHERE state='done') AS last
    FROM moderation_observations
    WHERE model=${model} AND version=${observationVersion}
      AND created_at > now() - interval '30 days'
    GROUP BY state, judgment, prediction, language`);
  const stats: ObservationStats = {
    model,
    version: observationVersion,
    queued: 0,
    failed: 0,
    skipped: 0,
    completed: 0,
    humanUncertain: 0,
    lastSuccess: null,
    overall: counts(),
    disagreements: [],
    languages: observationLanguages.map((language) => ({ language, ...counts() })),
    categories: observationLabels
      .filter((c) => c !== "uncertain")
      .map((category) => ({ category, ...counts() })),
  };
  for (const { state, judgment, prediction, language, n, last } of rows) {
    if (state === "unrated") stats.humanUncertain += n;
    else if (state === "queued" || state === "failed" || state === "skipped") stats[state] += n;
    else if (state === "done" && prediction) {
      stats.completed += n;
      if (last && (!stats.lastSuccess || new Date(last).getTime() > Date.parse(stats.lastSuccess))) {
        stats.lastSuccess = new Date(last).toISOString();
      }
      if (judgment !== prediction && prediction !== "uncertain") {
        const pair = stats.disagreements.find((r) => r.judgment === judgment && r.prediction === prediction);
        if (pair) pair.count += n;
        else stats.disagreements.push({ judgment, prediction, count: n });
      }
      compare(stats.overall, judgment, prediction, n);
      compare(stats.languages.find((c) => c.language === language)!, judgment, prediction, n);
      compare(stats.categories.find((c) => c.category === judgment)!, judgment, prediction, n);
    }
  }
  stats.disagreements.sort((a, b) => b.count - a.count);
  return stats;
}

export async function purgeObservations() {
  await db.execute(sql`DELETE FROM moderation_observations WHERE created_at <= now()-interval '30 days'`);
}

export function startObservations() {
  const cleanup = () =>
    purgeObservations().catch(() => console.error("[moderation] Observation cleanup failed"));
  void cleanup();
  setInterval(cleanup, 3_600_000).unref();
  if (observationMode() !== "enabled") return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await processOneObservation();
    } catch {
      console.error("[moderation] Observation worker unavailable");
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(tick, 15_000).unref();
}
