-- Synthetic load-test data. Run ONLY against a throwaway database.
-- 5,000 users (85% Dhaka, 15% Chittagong), 3 interests each, a session per user
-- (token lt_<n>), 20,000 posts, 50,000 messages between nearby users.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE seed_users AS
SELECT n,
       gen_random_uuid() AS id,
       CASE WHEN n % 100 < 85 THEN 23.70 + random() * 0.20 ELSE 22.30 + random() * 0.10 END AS lat,
       CASE WHEN n % 100 < 85 THEN 90.30 + random() * 0.20 ELSE 91.75 + random() * 0.10 END AS lng,
       CASE WHEN n % 100 < 85 THEN 'Dhaka' ELSE 'Chittagong' END AS city
FROM generate_series(1, 5000) AS n;

INSERT INTO users (id, username, latitude, longitude, city, country, last_active, is_registered, age_attested_at)
SELECT id, 'lt_user_' || n, lat, lng, city, 'Bangladesh', now() - (random() * interval '50 minutes'), false, now()
FROM seed_users;

INSERT INTO user_interests (user_id, interest)
SELECT u.id, (ARRAY['Music','Movies','Sports','Technology','Travel','Food','Art','Books','Gaming','Science','History','Nature','Fashion','Photography','Philosophy'])[1 + ((u.n * 7 + k * 5) % 15)]
FROM seed_users u, generate_series(0, 2) AS k;

INSERT INTO anonymous_sessions (user_id, session_token, expires_at)
SELECT id, 'lt_' || n, now() + interval '7 days' FROM seed_users;

INSERT INTO posts (user_id, content, latitude, longitude, city, country, created_at)
SELECT u.id, 'load test post ' || p, u.lat, u.lng, u.city, 'Bangladesh', now() - (random() * interval '7 days')
FROM generate_series(1, 20000) AS p
JOIN seed_users u ON u.n = 1 + (p % 5000);

INSERT INTO messages (sender_id, receiver_id, content, created_at, is_read)
SELECT a.id, b.id, 'load test message ' || m, now() - (random() * interval '7 days'), random() < 0.8
FROM generate_series(1, 50000) AS m
JOIN seed_users a ON a.n = 1 + (m % 5000)
JOIN seed_users b ON b.n = 1 + ((m * 31 + (m / 5000)) % 5000)
WHERE a.id <> b.id;
COMMIT;
ANALYZE;
