import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  trendHistoryPageSize,
  type TrendHistoryPage,
  trendThresholdSchema,
  trendThresholds,
  type TrendSettings,
} from "@shared/incidentFollowUps";
import { adminActionLogs, serverSettings } from "@shared/schema";
import { db } from "./db";

const key = "review_trend_thresholds";
const stored = z
  .object({
    revision: z.string().uuid(),
    thresholds: trendThresholdSchema,
  })
  .strict();
const update = stored.extend({
  revision: stored.shape.revision.nullable(),
  confirmed: z.literal(true),
});

export const trendSettingValue = sql`(SELECT value FROM server_settings WHERE key=${key})`;

export function readTrendSettings(value: unknown): TrendSettings {
  const parsed = stored.safeParse(value);
  return parsed.success
    ? parsed.data
    : { revision: null, thresholds: trendThresholds };
}

const historyQuery = z
  .object({
    offset: z
      .string()
      .regex(/^(0|[1-9]\d{0,5})$/)
      .default("0")
      .transform(Number),
  })
  .strict();
const rollback = update
  .omit({ thresholds: true })
  .extend({ changeId: z.string().uuid() });
const snapshots = z.object({
  old: trendThresholdSchema,
  next: trendThresholdSchema,
  rollbackOf: z.string().uuid().optional(),
});
const changeFilter = sql`l.action='set_review_trend_thresholds' AND l.target_type='server_settings'`;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function lockedSettings(tx: Tx, write: boolean) {
  // The same lock also covers the first change when there is no settings row.
  await tx.execute(
    write
      ? sql`SELECT pg_advisory_xact_lock(8472013014)`
      : sql`SELECT pg_advisory_xact_lock_shared(8472013014)`
  );
  const {
    rows: [row],
  } = await tx.execute<{ value: unknown }>(
    sql`SELECT ${trendSettingValue} AS value`
  );
  return readTrendSettings(row.value);
}

export async function listTrendHistory(req: Request, res: Response) {
  const input = historyQuery.safeParse(req.query);
  if (!input.success)
    return res.status(400).json({ message: "Invalid threshold history page." });
  const { offset } = input.data;
  const adminId = req.admin!.userId;
  try {
    const page = await db.transaction(async (tx): Promise<TrendHistoryPage> => {
      const { revision } = await lockedSettings(tx, false);
      const { rows } = await tx.execute<{
        id: string;
        at: string;
        administrator: string | null;
        details: unknown;
      }>(sql`
        SELECT l.id, l.created_at AT TIME ZONE 'UTC' AS at, u.username AS administrator, l.details
        FROM admin_action_logs l LEFT JOIN users u ON u.id=l.admin_id
        WHERE ${changeFilter}
        ORDER BY l.created_at DESC,l.id DESC
        LIMIT ${trendHistoryPageSize + 1} OFFSET ${offset}`);
      // Only project known, validated values. Missing or incompatible
      // snapshots keep their place in the history but cannot be restored.
      const items = rows
        .slice(0, trendHistoryPageSize)
        .map(({ id, at, administrator, details }) => {
          const values = snapshots.safeParse(details);
          if (!values.success) return null;
          return {
            id,
            at: new Date(at).toISOString(),
            administrator,
            rollbackOf: values.data.rollbackOf ?? null,
            before: values.data.old,
            after: values.data.next,
          };
        });
      await tx.insert(adminActionLogs).values({
        adminId,
        action: "view_review_trend_threshold_history",
        targetType: "server_settings",
        targetId: adminId,
        details: { offset, count: items.length, revision },
      });
      return { items, revision, more: rows.length > trendHistoryPageSize };
    });
    res.json(page);
  } catch {
    res.status(503).json({ message: "Unable to load threshold history." });
  }
}

export function saveTrendSettings(req: Request, res: Response) {
  const parsed = update.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({
      message: "Check all weekly alert thresholds and confirm the change.",
    });
  return changeSettings(req.admin!.userId, parsed.data, res);
}

export function rollbackTrendSettings(req: Request, res: Response) {
  const parsed = rollback.safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ message: "Choose a threshold change and confirm the rollback." });
  return changeSettings(req.admin!.userId, parsed.data, res);
}

async function changeSettings(
  adminId: string,
  input: z.infer<typeof update> | z.infer<typeof rollback>,
  res: Response
) {
  try {
    const result = await db.transaction(async (tx) => {
      const current = await lockedSettings(tx, true);
      if (current.revision !== input.revision) return null;
      let thresholds;
      if ("changeId" in input) {
        // Resolve the complete pre-change snapshot on the server. Never
        // accept client-provided target values on a rollback.
        const {
          rows: [source],
        } = await tx.execute<{ details: unknown }>(sql`
          SELECT l.details FROM admin_action_logs l WHERE ${changeFilter} AND l.id=${input.changeId} FOR SHARE`);
        const values = snapshots.safeParse(source?.details);
        if (!values.success) return "unavailable";
        thresholds = values.data.old;
      } else thresholds = input.thresholds;
      if (JSON.stringify(current.thresholds) === JSON.stringify(thresholds))
        return current;
      const value = { revision: randomUUID(), thresholds };
      const setting = { key, value, updatedAt: new Date(), updatedBy: adminId };
      await tx
        .insert(serverSettings)
        .values(setting)
        .onConflictDoUpdate({ target: serverSettings.key, set: setting });
      await tx.insert(adminActionLogs).values({
        adminId,
        action: "set_review_trend_thresholds",
        targetType: "server_settings",
        targetId: adminId,
        details: {
          old: current.thresholds,
          next: thresholds,
          ...("changeId" in input && { rollbackOf: input.changeId }),
        },
      });
      return value;
    });
    if (result === "unavailable")
      return res
        .status(404)
        .json({ message: "This threshold change is unavailable." });
    if (!result)
      return res.status(409).json({
        message: "Weekly alert thresholds changed. Reload before saving.",
      });
    res.json(result);
  } catch {
    res
      .status(503)
      .json({ message: "Unable to save weekly alert thresholds." });
  }
}
