-- Only in a disposable coffee_fixture database, after seed.sql and before app startup.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'coffee_fixture' OR (SELECT count(*) FROM users WHERE username LIKE 'lt_user_%') <> 5000
  THEN RAISE EXCEPTION 'Requires the isolated rehearsal fixture'; END IF;
END $$;
WITH places AS (
  SELECT id, (substring(username FROM '[0-9]+$')::int - 1) % 100 AS n
  FROM users WHERE username ~ '^lt_user_[0-9]+$'
)
UPDATE users u SET city = CASE WHEN n < 50 THEN 'Dhaka' WHEN n < 80 THEN 'Chattogram' ELSE 'Sylhet' END,
  latitude = CASE WHEN n < 50 THEN 23.81 WHEN n < 80 THEN 22.36 ELSE 24.89 END + random() * 0.1 - 0.05,
  longitude = CASE WHEN n < 50 THEN 90.41 WHEN n < 80 THEN 91.78 ELSE 91.87 END + random() * 0.1 - 0.05
FROM places p WHERE u.id = p.id;
UPDATE posts p SET latitude = u.latitude, longitude = u.longitude, city = u.city
FROM users u WHERE u.id = p.user_id AND u.username ~ '^lt_user_[0-9]+$';
INSERT INTO server_settings (key, value)
SELECT 'city-limit/Bangladesh/' || city, jsonb_build_object('country','Bangladesh','city',city,'limit',slots)
FROM (VALUES ('Dhaka',250), ('Chattogram',150), ('Sylhet',100)) AS fixture(city,slots);
COMMIT;
ANALYZE;
