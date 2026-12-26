// The facts the app's chat window shows about the other person: the same ones
// the Discover card shows, and nothing more (design:
// docs/design/2026-12-25-chat-window-who-claude-design-prompt.md).
import { snapCoord } from "./locationPrivacy";
import { distanceMeters } from "./joinPolicy";

/** The discovery radius. Beyond it a person is not listed in Discover, so the
 *  chat window does not say how far away they are either. */
export const CARD_RADIUS_KM = 50;

type Positioned = { latitude: number | null; longitude: number | null; ghostMode?: boolean | null };

/**
 * Distance for the chat window's card, or null. Null unless both people have a
 * GPS position, the other person is discoverable (not in ghost mode) and they
 * are inside the discovery radius. Measured on the same ~1 km grid as Discover,
 * so it cannot be used to find someone more exactly than Discover allows.
 * Server-side only: send the app `distanceBand()` of it, as Discover does.
 */
export function cardDistanceKm(viewer: Positioned, person: Positioned, radiusKm = CARD_RADIUS_KM): number | null {
  if (person.ghostMode) return null;
  if (viewer.latitude == null || viewer.longitude == null || person.latitude == null || person.longitude == null) return null;
  const km = distanceMeters(
    { latitude: snapCoord(viewer.latitude), longitude: snapCoord(viewer.longitude) },
    { latitude: snapCoord(person.latitude), longitude: snapCoord(person.longitude) },
  ) / 1000;
  return km <= radiusKm ? Math.round(km * 10) / 10 : null;
}

/** A person's interests, each once, in stored order. */
export function uniqueInterests(interests: readonly string[]): string[] {
  return Array.from(new Set(interests));
}
