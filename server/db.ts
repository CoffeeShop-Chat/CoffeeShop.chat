import type { NeonDatabase } from "drizzle-orm/neon-serverless";
import * as schema from "@shared/schema";
import { poolConfigFromEnv } from "./dbPoolConfig";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

const connectionString = process.env.DATABASE_URL;
// Pool size, wait/idle timeouts and the per-statement time limit (see dbPoolConfig.ts).
const poolConfig = poolConfigFromEnv(process.env);

// Use the Neon serverless (WebSocket) driver for Neon cloud databases, and the
// standard node-postgres driver for a local/standard Postgres instance. This
// lets the same codebase run against Neon in production and a local Postgres
// during development.
const isNeon = /neon\.tech|neon\.database|\.neon\.|neon\.build/i.test(connectionString);

// Both drivers expose the same Drizzle query API, so the node-postgres client is
// surfaced under the Neon type. This keeps full schema type inference for every
// consumer (storage.ts etc.) instead of widening to `any`.
let pool: { readonly waitingCount: number; query: (...args: any[]) => unknown; end: () => Promise<void> };
let db: NeonDatabase<typeof schema>;

if (isNeon) {
  const { Pool, neonConfig } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-serverless");
  const ws = (await import("ws")).default;
  neonConfig.webSocketConstructor = ws;
  const neonPool = new Pool({ connectionString, ...poolConfig });
  pool = neonPool;
  db = drizzle({ client: neonPool, schema });
} else {
  const pg = (await import("pg")).default;
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const pgPool = new pg.Pool({ connectionString, ...poolConfig });
  pool = pgPool;
  db = drizzle(pgPool, { schema }) as unknown as NeonDatabase<typeof schema>;
}

export { pool, db };
