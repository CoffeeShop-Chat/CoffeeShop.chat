import {canUse} from "./permissionQueries";
import {connected,reportConflict} from "./moderationConflicts";
import type { Request } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { adminActionLogs } from "@shared/schema";
import {
  correctionKinds,
  type Correction,
  type CorrectionKind,
  type QualityItem,
} from "@shared/qualityReview";
import type { db } from "./db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Case = QualityItem & {
  subject: string | null;
  postId: string | null;
  original: string;
  instruction: string | null;
};
type Staff = NonNullable<Request["admin"]>;
export const activeCorrection = sql`c.verified_at IS NULL AND c.withdrawn_at IS NULL`;
export const due = sql`c.approved_at + interval '24 hours'`;

// Called inside the human enforcement transaction. An unrelated action on
// another report, a member deleting a post, or expiry supplies no proof.
export async function recordExecution(
  tx: Tx,
  target: string,
  actor: string,
  kind: CorrectionKind
) {
  const { rows } = await tx.execute<{ review_id: string; id: string }>(sql`
    UPDATE moderation_corrections c SET executed_by=${actor},executed_at=clock_timestamp(),revision=gen_random_uuid(),
      penalty_expiry=CASE WHEN c.kind='suspend' THEN (SELECT expires_at FROM banned_users WHERE user_id=c.target_id) END,
      penalty_version=CASE WHEN c.kind IN ('ban','suspend') THEN
        (SELECT banned_at FROM banned_users WHERE user_id=c.target_id) ELSE c.penalty_version END
    WHERE ${activeCorrection} AND c.executed_at IS NULL AND c.kind=${kind} AND c.target_id=${target}
      AND CASE WHEN c.kind='lift' THEN EXISTS (
        SELECT FROM banned_users b JOIN moderation_quality_reviews q ON q.id=c.review_id
        WHERE b.user_id=c.target_id AND b.banned_at=c.penalty_version
          AND q.selection='lifted' AND q.reversed_by=${actor})
      ELSE c.owner_id=${actor} END
    RETURNING review_id,id`);
  for (const row of rows) {
    await tx.insert(adminActionLogs).values({
      adminId: actor,
      action: "execute_correction",
      targetType: "quality_review",
      targetId: row.review_id,
      details: { kind, correctionId: row.id },
    });
  }
  return rows.length>0;
}

// Lock order in enforcement is penalty then review. Never wait in reverse
// order when approving or verifying a correction.
export async function optionsFor(tx: Tx, row: Case, lock = false) {
  const options: CorrectionKind[] = [];
  if (row.kind === "post") {
    const { rows } = await tx.execute(
      sql`SELECT id FROM posts WHERE id=${row.postId} ${
        lock ? sql`FOR SHARE NOWAIT` : sql``
      }`
    );
    if (rows.length) options.push("remove");
  } else if (row.subject) {
    const {
      rows: [ban],
    } = await tx.execute<{ active: boolean; original: boolean }>(sql`
    SELECT b.is_active AND (b.expires_at IS NULL OR b.expires_at>clock_timestamp() AT TIME ZONE 'UTC') AS active,
      b.banned_at=u.reviewed_at AND b.banned_by=q.original_by AS original
    FROM banned_users b JOIN moderation_quality_reviews q ON q.id=${row.id}
      LEFT JOIN user_reports u ON u.id=q.user_report_id WHERE b.user_id=${
        row.subject
      }
    ${lock ? sql`FOR SHARE OF b NOWAIT` : sql``}`);
    if (!ban?.active) options.push("ban", "suspend");
    else if (
      ban.original &&
      ["ban_user", "suspend_user"].includes(row.original)
    )
      options.push("lift");
  }
  options.push("addendum");
  return options;
}

export async function ownersFor(tx: Tx, row: Case) {
  return (
    await tx.execute<{ id: string; username: string; canBan:boolean }>(sql`
  SELECT a.user_id AS id,u.username,${canUse(sql`a`,"investigations","bans")} AS "canBan" FROM admins a JOIN users u ON u.id=a.user_id
  WHERE ${canUse(sql`a`,"cases","evidence")} AND NOT ${connected(sql`a.user_id`,sql`${row.subject}::uuid`)}
    AND NOT ${reportConflict(sql`a.user_id`,sql`(SELECT coalesce(user_report_id,post_report_id) FROM moderation_quality_reviews WHERE id=${row.id})`)}
    AND NOT EXISTS(SELECT FROM user_reports r WHERE r.id=(SELECT user_report_id FROM moderation_quality_reviews WHERE id=${row.id}) AND r.reporter_id=a.user_id)
    AND NOT EXISTS(SELECT FROM post_reports r WHERE r.id=(SELECT post_report_id FROM moderation_quality_reviews WHERE id=${row.id}) AND r.reporter_id=a.user_id)
  ORDER BY u.username,a.user_id`)
  ).rows;
}

export async function readCorrection(tx: Tx, row: Case, admin: Staff) {
  if (row.stage !== "approved" && row.stage !== "closed") return;
  const {
    rows: [task],
  } = await tx.execute<Correction & { id: string; revision: string }>(sql`
 SELECT c.id,c.revision,c.kind,c.owner_id AS "ownerId",owner.username AS owner,
   coalesce(c.owner_id=${
     admin.userId
   },false) AS mine,c.approved_at AS "approvedAt",approver.username AS "approvedBy",
   ${due} AS "dueAt", coalesce(c.verified_at,now())>=${due} AS overdue,
   c.executed_at AS "executedAt",executor.username AS "executedBy",c.addendum,
   c.verified_at AS "verifiedAt", verifier.username AS "verifiedBy",
   CASE WHEN c.kind='remove' THEN c.target_id END AS "postId",
   c.verified_at IS NOT NULL OR (c.executed_at IS NOT NULL AND CASE
     WHEN c.kind='addendum' THEN c.addendum IS NOT NULL
     WHEN c.kind='remove' THEN NOT EXISTS(SELECT FROM posts WHERE id=c.target_id)
     ELSE EXISTS (SELECT FROM banned_users b WHERE b.user_id=c.target_id AND b.banned_at=c.penalty_version
       AND CASE WHEN c.kind='lift' THEN NOT b.is_active
         WHEN c.kind='ban' THEN b.is_active AND b.expires_at IS NULL
         WHEN c.kind='suspend' THEN b.is_active AND b.expires_at=c.penalty_expiry AND b.expires_at>clock_timestamp() AT TIME ZONE 'UTC'
         ELSE false END)
     END) AS matches
 FROM moderation_corrections c
 LEFT JOIN users owner ON owner.id=c.owner_id LEFT JOIN users approver ON approver.id=c.approved_by
 LEFT JOIN users executor ON executor.id=c.executed_by LEFT JOIN users verifier ON verifier.id=c.verified_by
 WHERE c.review_id=${
   row.id
 } AND c.withdrawn_at IS NULL AND (c.verified_at IS NULL)=${
    row.stage === "approved"
  }
 ORDER BY c.approved_at DESC LIMIT 1 FOR UPDATE OF c`);
  if (task && admin.role !== "super_admin" && !task.mine) return;
  if (task) {
    task.outdated =
      !!task.kind &&
      !task.executedAt &&
      !(await optionsFor(tx, row)).includes(task.kind);
  }
  return task;
}

export const correctionFields = {
  ownerId: z.string().uuid().optional(),
  kind: z.enum(correctionKinds).optional(),
  resolution: z.enum([
    "keep",
    "inconclusive",
    "approve",
    "complete",
    "reassign",
    "addendum",
    "withdraw",
  ]),
};
type Input = z.infer<z.ZodObject<typeof correctionFields>> & { note: string };
type Task = Awaited<ReturnType<typeof readCorrection>>;

export async function resolveCorrection(
  tx: Tx,
  admin: Staff,
  row: Case,
  task: Task,
  input: Input
) {
  const { resolution, ownerId, kind, note } = input;
  const assign = resolution === "approve" || resolution === "reassign";
  const configure =
    resolution === "approve" || (resolution === "reassign" && !task?.kind);
  if (assign !== !!ownerId || configure !== !!kind) return;
  if (resolution !== "addendum" && admin.role !== "super_admin") return;
  if (
    row.stage !==
    (["keep", "approve", "inconclusive"].includes(resolution)
      ? "escalated"
      : "approved")
  )
    return;
  const audit = {
    adminId: admin.userId,
    targetType: "quality_review",
    targetId: row.id,
  };
  if (assign) {
    if (!(await ownersFor(tx, row)).some((owner) => owner.id === ownerId && (owner.canBan || !["ban","suspend","lift"].includes(kind ?? task?.kind ?? ""))))
      return;
    if (kind && !(await optionsFor(tx, row, true)).includes(kind)) return;
  }
  let stage = "closed";
  let correctionId = task?.id;
  if (resolution === "approve") {
    const target = kind === "remove" ? row.postId : row.subject;
    const {
      rows: [created],
    } = await tx.execute<{ id: string }>(sql`
    INSERT INTO moderation_corrections(review_id,kind,target_id,owner_id,approved_by,approved_at,penalty_version)
      VALUES(${row.id},${kind},${target},${ownerId},${admin.userId},clock_timestamp(),
        CASE WHEN ${kind}='lift' THEN (SELECT banned_at FROM banned_users WHERE user_id=${target}) END)
    ON CONFLICT DO NOTHING RETURNING id`);
    if (!created) return;
    correctionId = created.id;
    stage = "approved";
  }
  if (row.stage === "approved") {
    if (!task) return;
    if (resolution === "reassign") {
      if (task.executedAt || task.outdated || task.ownerId === ownerId) return;
      await tx.execute(sql`UPDATE moderation_corrections SET owner_id=${ownerId},revision=gen_random_uuid()
       ${
         kind
           ? sql`,kind=${kind},target_id=${
               kind === "remove" ? row.postId : row.subject
             },
        penalty_version=CASE WHEN ${kind}='lift' THEN (SELECT banned_at FROM banned_users WHERE user_id=${
               row.subject
             }) END`
           : sql``
       }
       WHERE id=${task.id}`);
      stage = "approved";
    } else if (resolution === "withdraw") {
      await tx.execute(
        sql`UPDATE moderation_corrections SET withdrawn_at=clock_timestamp() WHERE id=${task.id}`
      );
      stage = "escalated";
      await tx.execute(
        sql`UPDATE moderation_quality_reviews SET stage='escalated',resolution=NULL,instruction=NULL WHERE id=${row.id}`
      );
    } else if (resolution === "addendum") {
      if (!task.mine || task.kind !== "addendum" || task.executedAt) return;
      await tx.execute(sql`UPDATE moderation_corrections SET executed_at=clock_timestamp(),executed_by=${admin.userId},
        addendum=${note},revision=gen_random_uuid() WHERE id=${task.id}`);
      stage = "approved";
    } else {
      if (!task.matches || !task.executedAt) return;
      if (
        task.kind === "lift" ||
        task.kind === "ban" ||
        task.kind === "suspend"
      ) {
        const locked = await tx.execute(
          sql`SELECT FROM banned_users WHERE user_id=${row.subject} FOR SHARE NOWAIT`
        );
        if (
          !locked.rows.length ||
          !(await readCorrection(tx, row, admin))?.matches
        )
          return;
      }
      await tx.execute(
        sql`UPDATE moderation_corrections SET verified_at=clock_timestamp(),verified_by=${admin.userId} WHERE id=${task.id}`
      );
      await tx.execute(
        sql`UPDATE moderation_quality_reviews SET stage='closed',completion=${note} WHERE id=${row.id}`
      );
    }
  } else {
    await tx.execute(
      sql`UPDATE moderation_quality_reviews SET stage=${stage},resolution=${resolution},instruction=${note} WHERE id=${row.id}`
    );
  }
  if (task && (resolution === "reassign" || resolution === "withdraw")) {
    // Keep free text on the private review, separate from the general audit log.
    await tx.execute(sql`UPDATE moderation_corrections
      SET changes=changes||jsonb_build_array(jsonb_build_object(
        'at',clock_timestamp(),'event',${resolution}::text,'actor',${
      admin.userId
    }::uuid,
        'owner',${ownerId ?? task.ownerId}::uuid,'note',${note}::text,
        'instruction',${
          resolution === "withdraw" ? row.instruction : null
        }::text))
      WHERE id=${task.id}`);
  }
  await tx.insert(adminActionLogs).values({
    ...audit,
    action:
      resolution === "addendum"
        ? "execute_correction"
        : "resolve_quality_review",
    details: {
      stage,
      resolution,
      correctionId,
      kind: kind ?? task?.kind,
      ownerId: ownerId ?? task?.ownerId,
    },
  });
  return { stage, resolution };
}
