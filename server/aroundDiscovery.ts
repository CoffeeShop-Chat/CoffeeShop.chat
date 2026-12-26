// People beyond "nearby", for a viewer in a quiet area: further away, or active
// earlier in the last 24 hours. Design:
// docs/superpowers/specs/2026-12-25-discovery-variety-design.md
import { sql } from "drizzle-orm";
import { bannedUsers, botUsers, userInterests, users } from "@shared/schema";
import { db } from "./db";
import { distanceKm, snapCoord } from "./locationPrivacy";
import { RecentDiscovery, WINDOW_SIZE, type RecentRow, type ViewerLocation } from "./recentDiscovery";
import { safetyHoldQuery } from "./safetyReview";

/** Below this many people nearby, the list is widened. */
export const DISCOVERY_MIN_PEOPLE = 20;
const DAY_MS = 86_400_000;
const SNAPSHOT_MS = 30_000;

/** 2: 50 km or the same city. 3: 100 km. 4: 300 km. 5: anywhere. (1 is "nearby".) */
export type AroundStep = 2 | 3 | 4 | 5;

type Place = Pick<RecentRow, "city" | "country" | "latitude" | "longitude">;

/** Distance on the privacy grid, or null when either side has no position. */
export function kmBetween(viewer: Pick<ViewerLocation, "latitude" | "longitude">, person: Pick<Place, "latitude" | "longitude">): number | null {
  if (viewer.latitude == null || viewer.longitude == null || person.latitude == null || person.longitude == null) return null;
  return distanceKm(snapCoord(viewer.latitude), snapCoord(viewer.longitude), snapCoord(person.latitude), snapCoord(person.longitude));
}

export function stepOf(person: Place, viewer: ViewerLocation, km: number | null): AroundStep {
  if (viewer.city && viewer.country && person.city === viewer.city && person.country === viewer.country) return 2;
  if (km == null) return 5;
  if (km <= 50) return 2;
  if (km <= 100) return 3;
  return km <= 300 ? 4 : 5;
}

/** Everyone from the steps needed to reach DISCOVERY_MIN_PEOPLE, nearest step
 *  first. The caller orders each step and cuts the list to one page. */
export function widen<T extends { step: AroundStep }>(nearbyCount: number, people: T[]): T[][] {
  const steps: T[][] = [];
  let total = nearbyCount;
  for (const step of [2, 3, 4, 5] as const) {
    if (total >= DISCOVERY_MIN_PEOPLE) break;
    const found = people.filter((person) => person.step === step);
    total += found.length;
    steps.push(found);
  }
  return steps;
}

// One snapshot shared by all viewers, so quiet areas cost no query each. Off
// outside production, like the "nearby" snapshot: tests must see every write.
const snapshot = process.env.NODE_ENV === "production" ? new RecentDiscovery(SNAPSHOT_MS) : undefined;

async function loadDay(): Promise<RecentRow[]> {
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - DAY_MS).toISOString();
  // "Nearby" drops a banned or paused account after an hour without activity.
  // Over 24 hours they would stay listed for a day, so leave them out here.
  const result = await db.execute<RecentRow>(sql`
    SELECT p.*, ARRAY_TO_JSON(ARRAY(
      SELECT DISTINCT i.interest FROM ${userInterests} i WHERE i.user_id = p.id
    )) AS interests
    FROM (
      SELECT u.id, u.latitude, u.longitude, u.country, u.city, u.is_registered,
             EXTRACT(EPOCH FROM u.last_active)::float8 * 1000 AS active_ms,
             EXTRACT(EPOCH FROM u.created_at)::float8 * 1000 AS created_ms
      FROM ${users} u
      WHERE u.ghost_mode = false AND u.last_active > ${cutoff}::timestamp
        AND NOT EXISTS (SELECT 1 FROM ${botUsers} b WHERE b.user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM ${bannedUsers} x WHERE x.user_id = u.id AND x.is_active
          AND (x.expires_at IS NULL OR x.expires_at > ${now}::timestamp))
        AND NOT EXISTS (${safetyHoldQuery(sql`u.id`)})
      ORDER BY u.last_active DESC, u.id LIMIT ${WINDOW_SIZE}
    ) p
  `);
  return result.rows;
}

/** Fail-soft: without this snapshot the list is simply not widened. */
export async function loadAround(load: () => Promise<RecentRow[]> = loadDay): Promise<RecentRow[]> {
  try {
    return await (snapshot ? snapshot.get(load) : load());
  } catch (error) {
    console.error("Discovery: could not load the 24-hour snapshot:", (error as Error)?.name ?? "error");
    return [];
  }
}
