# Database Overview

GeoWhisper uses **PostgreSQL** as its primary data store, accessed through the **Drizzle ORM** with a code-first schema defined in `shared/schema.ts`.

## Provider: Neon Serverless PostgreSQL

In production the application connects to a **Neon** hosted PostgreSQL instance. Neon is a serverless-compatible Postgres provider that exposes a WebSocket-based driver (`@neondatabase/serverless`) suited for edge and serverless runtimes. The package is verified in `package.json`:

```
"@neondatabase/serverless": "^0.10.4"
```

The server connection logic in `server/db.ts` detects whether the `DATABASE_URL` points to a Neon host (matching `/neon\.tech|neon\.database|\.neon\.|neon\.build/i`) and selects the appropriate driver automatically:

- **Neon host detected** — uses `@neondatabase/serverless` (`Pool` + `drizzle-orm/neon-serverless`)
- **Any other host** — falls back to the standard `pg` driver (`drizzle-orm/node-postgres`)

This dual-driver approach lets developers run the codebase against a local Postgres instance while production targets Neon without any code changes.

## Connection

The database URL is provided through the `DATABASE_URL` environment variable. The server will throw a startup error if this variable is absent. The value follows the standard libpq connection string format:

```
postgresql://<user>:<password>@<host>/<database>?sslmode=require
```

Never commit a real connection string to the repository. Use `<DATABASE_URL>` as a placeholder in documentation and example files.

## Schema Management: Drizzle ORM

The canonical schema is defined in TypeScript in `shared/schema.ts`. Drizzle ORM maps each `pgTable(...)` call to a PostgreSQL table. Changes to the schema file are the authoritative source of truth — the database must be kept in sync with the file, not the other way around.

`drizzle-kit` is the CLI companion for schema operations. Configuration lives in `drizzle.config.ts`:

```
out:     ./migrations
schema:  ./shared/schema.ts
dialect: postgresql
```

The `extensionsFilters: ["postgis"]` option tells drizzle-kit to ignore PostGIS-managed system tables (e.g. `spatial_ref_sys`) so they are never diffed or dropped.

## Applying Schema Changes

```bash
npm run db:push
# equivalent to: drizzle-kit push
```

`db:push` introspects the live database and applies DDL changes to match the current schema without generating a migration file. It is the primary workflow for iterating on the schema during development and for one-off production deployments on Neon.

For environments where an explicit migration trail is required, `drizzle-kit generate` produces SQL files in `migrations/` which can then be applied with `drizzle-kit migrate`. See [03 - Migrations and Seeding](./03_migrations_and_seeding.md) for details.

## Key Runtime Dependencies

| Package | Version | Purpose |
|---|---|---|
| `drizzle-orm` | ^0.39.1 | ORM core — query builder and schema types |
| `drizzle-kit` | ^0.31.7 | CLI for migrations and `db:push` |
| `drizzle-zod` | ^0.8.3 | Auto-generates Zod validators from Drizzle tables (0.8+ is required for Zod 4) |
| `@neondatabase/serverless` | ^0.10.4 | Neon WebSocket driver |
| `pg` | (transitive) | Standard node-postgres driver (local dev fallback) |
| `ws` | ^8.18.0 | WebSocket implementation required by the Neon driver |

## Related Documents

- [02 - Schema and Tables](./02_schema_and_tables.md) — full table inventory
- [03 - Migrations and Seeding](./03_migrations_and_seeding.md) — migration files and seed scripts
- [04 - Backup and Restore](./04_backup_restore.md) — backup strategy and restore procedures
