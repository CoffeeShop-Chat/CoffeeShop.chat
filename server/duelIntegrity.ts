import { sql } from "drizzle-orm";
import { db } from "./db";

export type DuelSample = {
  player: string; duels: number; answers: number; fast: number; spread: number;
  correct: number; categories: number; opponents: number; ranked: number;
};

// Observation only. Require multiple matches and independent signals. Accuracy
// alone contributes nothing. Never call this from scoring or enforcement.
export function observePlayer(sample: DuelSample) {
  const { duels, answers, fast, spread, correct, categories, opponents } = sample;
  if (duels < 5 || answers < 25) return 0;
  const rapid = fast / answers >= 0.4;
  const regular = spread <= 120;
  const broad = categories >= 3 && correct / answers >= 0.95;
  const repeated = duels >= 10 && opponents === 1;
  if (!rapid && !regular) return 0;
  return Number(rapid) * 40 + Number(regular) * 35 + Number(broad) * 15 + Number(repeated) * 10;
}

export async function duelObservations() {
  // On-demand, bounded to recent completed human games. No device identifiers,
  // question text, chat content or additional persistent profiles.
  const {rows} = await db.execute<DuelSample>(sql`
    WITH recent AS (
      SELECT id, challenger_id, opponent_id FROM duels
      WHERE status = 'completed' AND NOT is_bot_opponent AND opponent_id IS NOT NULL
        AND completed_at >= (now() AT TIME ZONE 'UTC') - interval '30 days'
      ORDER BY completed_at DESC, id LIMIT 10000
    ), samples AS (
      SELECT a.user_id, d.id, p.rating_after IS NOT NULL AS rated,
        CASE WHEN a.user_id = d.challenger_id THEN d.opponent_id ELSE d.challenger_id END peer,
        EXTRACT(EPOCH FROM (a.answered_at - a.server_revealed_at))*1000 ms,
        a.points_awarded > 0 AS correct, length(q.question) AS chars, q.interest
      FROM recent d JOIN duel_answers a ON a.duel_id = d.id
      JOIN duel_participants p ON p.duel_id = a.duel_id AND p.user_id = a.user_id
      JOIN trivia_questions q ON q.id = a.question_id
      WHERE a.answered_at >= a.server_revealed_at
    )
    SELECT user_id AS player, count(DISTINCT id)::int duels, count(*)::int answers,
      count(*) FILTER (WHERE correct AND chars >= 60 AND ms < 1000)::int fast,
      round(stddev_pop(ms))::int spread, count(*) FILTER (WHERE correct)::int correct,
      count(DISTINCT interest)::int categories, count(DISTINCT peer)::int opponents,
      count(DISTINCT id) FILTER (WHERE rated)::int ranked
    FROM samples GROUP BY user_id HAVING count(*) >= 25 AND count(DISTINCT id) >= 5
  `);
  const candidates = rows.map(row => ({ ...row, score: observePlayer(row) }))
    .filter(row => row.score >= 50).sort((a,b) => b.score - a.score);
  return { eligible: rows.length, matches: candidates.length, players: candidates.slice(0, 20) };
}
