import type { EnrichedDuel } from "@/lib/duelApi";

/**
 * One readable line for a duel in the list. The opponent's score appears only
 * once the duel is over (the server sends null before that, for fairness).
 * Replaces the terse "768 · — · your run is in" (walkthrough, 2026-12-17).
 */
export function duelRowSummary(
  d: Pick<EnrichedDuel, "isBotOpponent" | "opponentUsername" | "yourScore" | "opponentScore" | "uiStatus" | "meta">,
): string {
  const them = d.isBotOpponent ? "DuelBot" : d.opponentUsername ?? "your opponent";
  switch (d.uiStatus) {
    case "your-turn":
      return d.meta === "they're waiting" ? `Your turn · ${them} has played` : "Your turn";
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
