-- Idempotent trivia content corrections (pre-launch audit 2026-07-07, section #8).
-- Targeted by question TEXT (not id) so it is portable across environments — the
-- same question can carry a different id in prod after the import/dedup. Each
-- UPDATE is a no-op once applied. Apply to prod AFTER the trivia pool is imported:
--   psql "$DATABASE_URL" -f db/fixes/2026-07-07-trivia-content-fixes.sql

-- 1. A blank ("") 4th answer option rendered an empty choice. Replace it with a
--    clearly-wrong distractor ("<=" is not an equality operator).
UPDATE trivia_questions
SET wrong_answers = '["=", "!=", "<="]'::jsonb
WHERE question = 'In most programming languages, which operator checks if two values are equal?'
  AND wrong_answers @> '[""]'::jsonb;

-- 2. Grammar fix: "was refers to" -> "refers to".
UPDATE trivia_questions
SET question = 'What name refers to Nazi Germany''s bombing raids against Great Britain in World War II?'
WHERE question = 'What name was refers to Nazi Germany''s bombing raids against Great Britain in World War II?';
