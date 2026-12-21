import {
  createHash,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  emergencyTestDays,
  emergencyTestMinutes,
  receiptMinutes,
  receiptAttemptLimit,
  receiptPattern,
} from "@shared/incidentFollowUps";
import { adminActionLogs } from "@shared/schema";
import { activeSuper } from "./accessRequests";
import { db } from "./db";
import {
  reviewerEmergencyContact,
  sendReviewerEmergencyTest,
} from "./emailService";

// A dedicated receipt format avoids asking staff to relay sign-in codes.
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newReceipt() {
  return (
    "RCPT-" +
    Array.from({ length: 4 }, () =>
      Array.from(
        { length: 4 },
        () => alphabet[randomInt(alphabet.length)]
      ).join("")
    ).join("-")
  );
}
function receiptDigest(id: string, code: string) {
  return createHash("sha256")
    .update(
      "operator-test-receipt/" +
        id +
        "/" +
        code.toUpperCase().replace(/[- ]/g, "")
    )
    .digest();
}

const confirmation = z.object({ confirmed: z.literal(true) }).strict();
const fingerprint = (email: string) =>
  createHash("sha256")
    .update("reviewer-mail-test/" + email)
    .digest("hex");

// Use database time after taking the shared lock, including after a restart.
const cooldown = sql`(SELECT started_at + ${emergencyTestMinutes} * interval '1 minute'
  FROM reviewer_emergency_tests ORDER BY started_at DESC,id DESC LIMIT 1)`;

// Test dates belong to the configured mailbox. Real alert dates and the test
// audit trail cover all destinations without returning any mailbox identifier.
export function emergencyTestHealth(email?: string) {
  const contact = email ? fingerprint(email) : null;
  return sql`(
    SELECT json_build_object(
      'lastConfirmedAt',last_confirmed,
      'lastAlertAcceptedAt',(SELECT max(sent_at) FROM reviewer_emergency_mail),
      'lastAlertFailedAt',(SELECT max(last_failed_at) FROM reviewer_emergency_mail),
      'lastTestAcceptedAt',last_accepted,'lastTestFailedAt',last_failed,
      'due',${!!email}::boolean AND (last_accepted IS NULL OR
        last_accepted<=statement_timestamp()-${emergencyTestDays} * interval '24 hours'),
      'retryAt',CASE WHEN retry_at>statement_timestamp() THEN retry_at END,
      'tests',(SELECT coalesce(json_agg(json_build_object(
          'startedAt',t.started_at,'finishedAt',t.finished_at,
          'id',t.id,'administrator',u.username,
          'confirmedAt',t.confirmed_at,'confirmedBy',verifier.username,
          'receiptExpiresAt',t.receipt_expires_at,
          'attemptsRemaining',CASE WHEN t.recipient_hash=${contact} AND t.outcome='accepted'
            AND t.receipt_hash IS NOT NULL AND t.receipt_expires_at>statement_timestamp()
            AND t.confirmed_at IS NULL AND t.receipt_attempts<${receiptAttemptLimit}
            THEN ${receiptAttemptLimit}::int-t.receipt_attempts END,
          'outcome',CASE
            WHEN t.confirmed_at IS NOT NULL THEN 'confirmed'
            WHEN t.receipt_attempts>=${receiptAttemptLimit} THEN 'locked'
            WHEN t.receipt_expires_at<=statement_timestamp() THEN 'expired'
            ELSE t.outcome END
        ) ORDER BY t.started_at DESC,t.id DESC),'[]'::json)
        FROM (SELECT * FROM reviewer_emergency_tests ORDER BY started_at DESC,id DESC LIMIT 10) t
        LEFT JOIN admin_action_logs l ON l.id=t.id AND l.action='test_reviewer_emergency_mail'
        LEFT JOIN users u ON u.id=l.admin_id
        LEFT JOIN users verifier ON verifier.id=t.confirmed_by)
    ) FROM (
      SELECT max(confirmed_at) AS last_confirmed, max(finished_at) FILTER(WHERE outcome='accepted') AS last_accepted,
        max(finished_at) FILTER(WHERE outcome='failed') AS last_failed,
        ${cooldown} AS retry_at
      FROM reviewer_emergency_tests WHERE recipient_hash=${contact}
    ) summary)`;
}

export async function testEmergencyMail(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  if (
    Object.keys(req.query).length ||
    !confirmation.safeParse(req.body).success
  )
    return res
      .status(400)
      .json({ message: "Confirm the emergency email test." });
  const { email } = reviewerEmergencyContact();
  if (!email)
    return res
      .status(409)
      .json({ message: "Emergency operator email is unavailable." });
  const actor = req.admin!;
  const id = randomUUID();
  try {
    const claim = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(8472013017)`);
      const {
        rows: [state],
      } = await tx.execute<{ retry: number | null }>(sql`
        SELECT ceil(extract(epoch FROM (${cooldown}-statement_timestamp())))::int AS retry
        FROM admins a WHERE a.id=${actor.id} AND a.user_id=${actor.userId}
          AND ${activeSuper(sql`a`)} FOR SHARE`);
      if (!state) return "forbidden";
      if (state.retry && state.retry > 0) return state.retry;
      await tx.execute(
        sql`INSERT INTO reviewer_emergency_tests(id,recipient_hash) VALUES (${id},${fingerprint(
          email
        )})`
      );
      await tx.insert(adminActionLogs).values({
        id,
        adminId: actor.userId,
        action: "test_reviewer_emergency_mail",
        targetType: "emergency_test",
        targetId: id,
      });
      return "claimed";
    });
    if (claim === "forbidden") return res.sendStatus(403);
    if (typeof claim === "number")
      return res
        .status(429)
        .set("Retry-After", String(claim))
        .json({ message: "A test was requested recently." });
  } catch {
    return res.status(503).json({ message: "Unable to start the email test." });
  }

  // Commit the audit record before contacting the provider. A crash leaves
  // an unconfirmed attempt. Never retry an on-demand test automatically.
  const receipt = newReceipt();
  let outcome = "accepted";
  try {
    await sendReviewerEmergencyTest(email, id, receipt);
  } catch {
    outcome = "failed";
  }
  try {
    await db.execute(
      sql`UPDATE reviewer_emergency_tests SET finished_at=statement_timestamp(),outcome=${outcome},
        receipt_hash=${
          outcome === "accepted"
            ? receiptDigest(id, receipt).toString("hex")
            : null
        },
        receipt_expires_at=CASE WHEN ${outcome}::text='accepted' THEN statement_timestamp()+${receiptMinutes}*interval '1 minute' END
        WHERE id=${id}`
    );
  } catch {
    return res.status(503).json({
      message: "Unable to record the test outcome. Check the operator inbox.",
    });
  }
  if (outcome === "failed")
    return res
      .status(502)
      .json({ message: "The provider did not confirm the test email." });
  return res.json({ outcome });
}

const receiptInput = z
  .object({
    testId: z
      .string()
      .uuid()
      .transform((id) => id.toLowerCase()),
    code: z.string().max(40).trim().regex(receiptPattern),
  })
  .strict();

export async function confirmEmergencyReceipt(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const input = receiptInput.safeParse(req.body);
  if (Object.keys(req.query).length || !input.success)
    return res
      .status(400)
      .json({ message: "Enter the receipt code from the test email." });
  const { email } = reviewerEmergencyContact();
  if (!email)
    return res
      .status(409)
      .json({ message: "Emergency operator email is unavailable." });
  const { testId, code } = input.data;
  const actor = req.admin!;
  try {
    const result = await db.transaction(async (tx) => {
      const {
        rows: [account],
      } = await tx.execute(sql`SELECT a.id FROM admins a WHERE a.id=${actor.id}
        AND a.user_id=${actor.userId} AND ${activeSuper(sql`a`)} FOR SHARE`);
      if (!account) return "forbidden";
      // Serialize both successful and incorrect guesses, including across servers.
      const {
        rows: [test],
      } = await tx.execute<{
        receipt_hash: string;
        receipt_attempts: number;
      }>(sql`
        SELECT receipt_hash,receipt_attempts FROM reviewer_emergency_tests
        WHERE id=${testId} AND recipient_hash=${fingerprint(
        email
      )} AND outcome='accepted'
          AND confirmed_at IS NULL AND receipt_hash IS NOT NULL AND receipt_attempts<${receiptAttemptLimit}
        FOR UPDATE`);
      if (!test) return "unavailable";
      const matches = timingSafeEqual(
        receiptDigest(testId, code),
        Buffer.from(test.receipt_hash, "hex")
      );
      const remaining =
        receiptAttemptLimit - test.receipt_attempts - (matches ? 0 : 1);
      const outcome = matches
        ? "confirmed"
        : remaining
        ? "incorrect"
        : "locked";
      // Check expiry after the row lock, not when the request first arrived.
      const { rows } = await tx.execute(sql`
        UPDATE reviewer_emergency_tests SET
          receipt_attempts=receipt_attempts+${matches ? 0 : 1}::int,
          receipt_hash=CASE WHEN ${
            matches || !remaining
          } THEN NULL ELSE receipt_hash END,
          confirmed_at=CASE WHEN ${matches} THEN statement_timestamp() END,
          confirmed_by=${matches ? actor.userId : null}
        WHERE id=${testId} AND receipt_expires_at>statement_timestamp() RETURNING id`);
      if (!rows.length) return "unavailable";
      await tx.insert(adminActionLogs).values({
        adminId: actor.userId,
        action: "confirm_reviewer_emergency_mail",
        targetType: "emergency_test",
        targetId: testId,
        details: { outcome },
      });
      return outcome;
    });
    if (result === "forbidden") return res.sendStatus(403);
    if (result === "unavailable")
      return res
        .status(409)
        .json({ message: "This test can no longer be confirmed." });
    if (result === "locked")
      return res
        .status(429)
        .json({ message: "Attempt limit reached for this test." });
    if (result === "incorrect")
      return res.status(422).json({ message: "Incorrect receipt code." });
    return res.json({ outcome: result });
  } catch {
    return res
      .status(503)
      .json({ message: "Unable to record receipt. Refresh the test history." });
  }
}
