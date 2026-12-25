// The Duels page lists the 50 newest duels of every state. They used to sit in
// one list headed "Active duels", finished ones included (a phone showed
// "Active duels · 1" above a duel marked "You lost", 2026-12-26). Two sections
// now: what is still in play, and what is over. Pure; mirrored for the app in
// mobile/src/utils/duelSections.ts. Design:
// docs/design/2026-12-26-duels-list-sections-claude-design-prompt.md

type Status = "your-turn" | "waiting" | "won" | "lost" | "draw" | "expired";

/** Finished rows shown before the "Show all N" row. */
export const FINISHED_FOLD = 5;

export function splitDuels<T extends { uiStatus: Status }>(duels: readonly T[]): { inPlay: T[]; finished: T[] } {
  const yourTurn: T[] = [];
  const waiting: T[] = [];
  const finished: T[] = [];
  for (const duel of duels) {
    if (duel.uiStatus === "your-turn") yourTurn.push(duel);
    else if (duel.uiStatus === "waiting") waiting.push(duel);
    else finished.push(duel);
  }
  // What needs you comes first; inside each group the server's order (newest
  // first) is kept.
  return { inPlay: [...yourTurn, ...waiting], finished };
}

/** The finished rows to draw, and how many there are when some are folded away. */
export function foldFinished<T>(finished: readonly T[], showAll: boolean): { rows: T[]; hiddenTotal: number | null } {
  if (showAll || finished.length <= FINISHED_FOLD) return { rows: [...finished], hiddenTotal: null };
  return { rows: finished.slice(0, FINISHED_FOLD), hiddenTotal: finished.length };
}
