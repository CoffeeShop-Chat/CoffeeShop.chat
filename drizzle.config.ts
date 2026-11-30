import { defineConfig } from "drizzle-kit";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
  // Ignore PostGIS-managed tables (e.g. spatial_ref_sys) so drizzle-kit doesn't
  // try to diff/drop them.
  extensionsFilters: ["postgis"],
});
