import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";

/**
 * How often SupportBot was asked a question, and how often it had no answer.
 * Two numbers and the day counting began, in one `server_settings` row. No
 * text and no account: what somebody asked is not kept here.
 */
const KEY = "supportbot_question_counts";

const stored = z.object({
  asked: z.number().int().nonnegative(),
  unanswered: z.number().int().nonnegative(),
  since: z.string().nullable(),
});
export type SupportQuestionCounts = z.infer<typeof stored>;

const NONE: SupportQuestionCounts = { asked: 0, unanswered: 0, since: null };

/** One question put to SupportBot: commands, bug reports and feature requests are not questions. */
export async function countSupportQuestion(answered: boolean): Promise<void> {
  const missed = answered ? 0 : 1;
  await db.execute(sql`
    INSERT INTO server_settings (key, value, updated_at)
    VALUES (
      ${KEY},
      jsonb_build_object('asked', 1, 'unanswered', ${missed}::int, 'since', to_jsonb(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'))),
      now()
    )
    ON CONFLICT (key) DO UPDATE SET
      value = jsonb_build_object(
        'asked', COALESCE((server_settings.value->>'asked')::int, 0) + 1,
        'unanswered', COALESCE((server_settings.value->>'unanswered')::int, 0) + ${missed}::int,
        'since', COALESCE(server_settings.value->'since', 'null'::jsonb)
      ),
      updated_at = now()
  `);
}

/** Zeros when nothing was counted yet or the row cannot be read. */
export async function getSupportQuestionCounts(): Promise<SupportQuestionCounts> {
  const { rows } = await db.execute<{ value: unknown }>(sql`SELECT value FROM server_settings WHERE key = ${KEY}`);
  if (!rows[0]) return NONE;
  const parsed = stored.safeParse(rows[0].value);
  return parsed.success ? parsed.data : NONE;
}
