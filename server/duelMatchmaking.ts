import { storage } from "./storage";
import { MATCHMAKING_BASE_BAND } from "./duelConfig";

export interface Candidate { userId: string; isOnline: boolean; }
export interface MatchChoice {
  opponentId: string | null;
  isBot: boolean;
  mode: "live" | "async" | "bot" | "none";
}

/** Pure selection policy: live human → async human → bot → none (spec §4.4). */
export function chooseOpponent(candidates: Candidate[], opts: { allowBot: boolean }): MatchChoice {
  const live = candidates.find(c => c.isOnline);
  if (live) return { opponentId: live.userId, isBot: false, mode: "live" };
  if (candidates.length > 0) return { opponentId: candidates[0].userId, isBot: false, mode: "async" };
  if (opts.allowBot) return { opponentId: null, isBot: true, mode: "bot" };
  return { opponentId: null, isBot: false, mode: "none" };
}

/**
 * Resolve a real opponent from the DB. `isOnline(userId)` is injected so the
 * route can check it against the live WebSocket connection map.
 */
export async function findMatch(
  userId: string,
  isOnline: (id: string) => boolean,
  opts: { allowBot: boolean },
): Promise<MatchChoice> {
  const stats = await storage.getOrCreateUserGameStats(userId);
  const band = MATCHMAKING_BASE_BAND + stats.glickoRd;
  const rows = await storage.findDuelOpponentCandidates(
    userId, stats.glickoRating - band, stats.glickoRating + band, 20,
  );
  const candidates: Candidate[] = rows.map(r => ({ userId: r.userId, isOnline: isOnline(r.userId) }));
  return chooseOpponent(candidates, opts);
}
