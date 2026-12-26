import type { EnrichedDuel } from "@/lib/duelApi";

/**
 * One readable line for a duel in the list. The opponent's score appears only
 * once the duel is over (the server sends null before that, for fairness).
 * Replaces the terse "768 · — · your run is in" (walkthrough, 2026-12-17).
 */
export function duelRowSummary(
  d: Pick<EnrichedDuel, "isBotOpponent" | "opponentUsername" | "yourScore" | "opponentScore" | "uiStatus" | "meta">
    & Partial<Pick<EnrichedDuel, "youChallenged" | "opponentPlayed">>,
): string {
  const them = d.isBotOpponent ? "DuelBot" : d.opponentUsername ?? "your opponent";
  switch (d.uiStatus) {
    case "your-turn":
      // Say who is waiting on whom. "has played" only when they have: it used to
      // be shown to the person who had just sent the challenge.
      if (d.opponentPlayed ?? d.meta === "they're waiting") return `Your turn · ${them} has played`;
      if (d.youChallenged) return `Your turn · you challenged ${them}`;
      if (d.youChallenged === false) return `Your turn · ${them} challenged you`;
      return "Your turn";
    case "waiting":
      return `You scored ${d.yourScore} · waiting for ${them}`;
    case "expired":
      return `You scored ${d.yourScore} · expired`;
    default: {
      const parts = [`You ${d.yourScore}`, `${them} ${d.opponentScore ?? "—"}`];
      const rating = /^rated · ([+-]\d+)$/.exec(d.meta ?? "");
      if (rating) parts.push(`rating ${rating[1]}`);
      else if (d.meta === "practice" || d.meta === "casual" || d.meta === "rated") parts.push(d.meta);
      return parts.join(" · ");
    }
  }
}
