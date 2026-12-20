import type { RequestHandler } from "express";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { adminActionLogs, serverSettings } from "@shared/schema";
import { features, pauseMinutes, type Feature, type Pause } from "@shared/incident";
import { db } from "./db";

const names = Object.keys(features) as [Feature, ...Feature[]];
export const pauseInput = z.object({
  feature: z.enum(names),
  minutes: z.number().refine(n => pauseMinutes.some(v => v === n)),
}).strict();

const key = (feature: Feature) => `pause_${feature}`;

function expiry(value: unknown): string | null {
  if (typeof value !== "string" || !(Date.parse(value) > Date.now())) return null;
  return value;
}

export async function getPauses(): Promise<Pause[]> {
  const rows = await db.select().from(serverSettings).where(inArray(serverSettings.key, names.map(key)));
  return names.map(feature => ({ feature, until: expiry(rows.find(r => r.key === key(feature))?.value) }));
}

export async function setPause({ feature, minutes }: z.infer<typeof pauseInput>, adminId: string, ipAddress?: string) {
  const until = minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
  await db.transaction(async tx => {
    const record = { key: key(feature), value: until ?? false, updatedAt: new Date(), updatedBy: adminId };
    await tx.insert(serverSettings).values(record).onConflictDoUpdate({ target: serverSettings.key, set: record });
    await tx.insert(adminActionLogs).values({
      adminId, ipAddress, action: minutes ? "pause_feature" : "resume_feature",
      targetType: "server_settings", targetId: "00000000-0000-0000-0000-000000000000",
      details: { feature, minutes, until },
    });
  });
}

export function unlessPaused(feature: Exclude<Feature, "conversations">): RequestHandler {
  return async (_req, res, next) => {
    try {
      const [row] = await db.select().from(serverSettings).where(eq(serverSettings.key, key(feature)));
      const until = expiry(row?.value);
      if (!until) return next();
      res.set("Retry-After", String(Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 1000))));
      res.status(503).json({ message: `${features[feature]} are temporarily paused. Please try again later.`, until });
    } catch (error) {
      next(error);
    }
  };
}
