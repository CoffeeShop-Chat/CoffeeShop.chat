-- PostGIS Extension Migration for GeoWhisper/Coffeeshop.chat
-- This script enables PostGIS spatial database functionality
-- Required for local feed GPS-based filtering using ST_DWithin

-- ========================================
-- STEP 1: Enable PostGIS Extension
-- ========================================
-- PostGIS provides geographic object support for PostgreSQL
-- Required for: ST_Point, ST_DWithin, geography type
CREATE EXTENSION IF NOT EXISTS postgis;

-- Verify PostGIS is installed
-- Expected output: postgis | 3.x.x | ...
SELECT extname, extversion, extrelocatable
FROM pg_extension
WHERE extname = 'postgis';

-- ========================================
-- STEP 2: Add Spatial Indexes
-- ========================================
-- These indexes significantly improve query performance
-- for location-based searches

-- Index for posts with geographic coordinates
-- Used by: /api/posts/local endpoint with GPS filtering
-- Query: ST_DWithin(ST_Point(longitude, latitude)::geography, ...)
DROP INDEX IF EXISTS idx_posts_location;
CREATE INDEX idx_posts_location
ON posts USING GIST (
  ST_Point(longitude, latitude)
)
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Index for users by city and country
-- Used by: /api/posts/local endpoint with city-based filtering
-- Query: WHERE country = ? AND city = ?
DROP INDEX IF EXISTS idx_users_city_country;
CREATE INDEX idx_users_city_country
ON users (country, city)
WHERE country IS NOT NULL AND city IS NOT NULL;

-- Index for users with GPS coordinates
-- Used by: /api/users/active endpoint with GPS filtering
DROP INDEX IF EXISTS idx_users_location;
CREATE INDEX idx_users_location
ON users USING GIST (
  ST_Point(longitude, latitude)
)
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- ========================================
-- STEP 3: Verify Indexes
-- ========================================
-- Check that all indexes were created successfully
SELECT
  schemaname,
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE indexname IN (
  'idx_posts_location',
  'idx_users_city_country',
  'idx_users_location'
)
ORDER BY tablename, indexname;

-- ========================================
-- STEP 4: Test PostGIS Functions
-- ========================================
-- Verify that PostGIS functions work correctly

-- Test 1: ST_Point function (creates a geometric point)
SELECT ST_Point(-73.935242, 40.730610) AS test_point;

-- Test 2: ST_DWithin function (distance search)
-- This tests the exact function used in local posts queries
SELECT ST_DWithin(
  ST_Point(-73.935242, 40.730610)::geography,  -- New York City
  ST_Point(-73.935242, 40.730610)::geography,  -- Same location
  50000  -- 50km radius in meters
) AS within_radius;
-- Expected output: true (t)

-- Test 3: Check if any posts have GPS coordinates
SELECT COUNT(*) AS posts_with_gps
FROM posts
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Test 4: Check if any users have GPS coordinates
SELECT COUNT(*) AS users_with_gps
FROM users
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Test 5: Check if any users have city location
SELECT COUNT(*) AS users_with_city
FROM users
WHERE country IS NOT NULL AND city IS NOT NULL;

-- ========================================
-- MIGRATION COMPLETE
-- ========================================
-- PostGIS extension and indexes are now ready
-- The local feed should now work with GPS-based filtering
--
-- If you see errors about ST_DWithin or geography type,
-- make sure this migration was run successfully.
