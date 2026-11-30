# Database Migrations

This directory contains SQL migration scripts for the GeoWhisper/Coffeeshop.chat application.

## Available Migrations

### `enable_postgis.sql`

Enables PostGIS extension and creates spatial indexes for location-based features.

**When to run:**
- After deploying to a new database
- If you see errors about `ST_DWithin` or `geography` type
- If local feed is not working in production

**How to run:**

#### Option 1: Using psql command-line
```bash
psql $DATABASE_URL -f db/migrations/enable_postgis.sql
```

#### Option 2: Using database client (pgAdmin, DBeaver, etc.)
1. Connect to your production database
2. Open `enable_postgis.sql`
3. Execute the entire script
4. Review the output to ensure no errors

#### Option 3: Using Replit Database (if applicable)
1. Open the Replit Database tab
2. Click "Run Query"
3. Paste the contents of `enable_postgis.sql`
4. Execute

**What it does:**
1. ✅ Enables PostGIS extension
2. ✅ Creates spatial index on posts table (GPS coordinates)
3. ✅ Creates index on users table (city/country)
4. ✅ Creates spatial index on users table (GPS coordinates)
5. ✅ Runs verification tests

**Expected output:**
- PostGIS version info
- List of created indexes
- Test results showing PostGIS functions work

## Troubleshooting

### "permission denied to create extension"
**Solution:** Your database user needs SUPERUSER privileges or the extension must be created by a superuser.

Ask your database administrator to run:
```sql
CREATE EXTENSION IF NOT EXISTS postgis;
```

### "extension postgis does not exist"
**Solution:** PostGIS needs to be installed on the PostgreSQL server.

For managed databases (Neon, Supabase, etc.):
- PostGIS is usually pre-installed, just needs to be enabled
- Contact support if unavailable

For self-hosted PostgreSQL:
```bash
# Ubuntu/Debian
sudo apt-get install postgresql-postgis

# macOS (Homebrew)
brew install postgis
```

### Verify PostGIS is enabled
```sql
SELECT * FROM pg_extension WHERE extname = 'postgis';
```

If empty, PostGIS is not enabled.

## Production Deployment Checklist

Before deploying code that uses PostGIS:

- [ ] Run `enable_postgis.sql` on production database
- [ ] Verify indexes are created (check query in script)
- [ ] Test local feed endpoint works
- [ ] Check production logs for PostGIS errors
- [ ] Monitor query performance

## Performance Notes

The spatial indexes (`GIST`) significantly improve query performance:

- **Without index:** Full table scan, slow for large datasets
- **With index:** Spatial query optimization, ~100x faster

Expected query times (with indexes):
- < 50ms for ~1000 posts
- < 100ms for ~10,000 posts
- < 200ms for ~100,000 posts
