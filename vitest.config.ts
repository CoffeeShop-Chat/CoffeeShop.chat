import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";
import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";

// Load the dedicated test-database env (if present) so workers point at geowhisper_test.
const testEnv = loadEnv({ path: ".env.test" }).parsed ?? {};

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [tsconfigPaths()],
  // Same JSX runtime as the Vite app build, so tests can render client components.
  esbuild: { jsx: "automatic" },
  // tsconfig scopes its `paths` to client/server/shared and excludes *.test.ts,
  // so vite-tsconfig-paths won't resolve aliases inside test files. Declare them
  // here so tests can import `@shared/*` / `@/*` directly.
  resolve: {
    alias: {
      "@shared": r("./shared"),
      "@": r("./client/src"),
    },
  },
  test: {
    // Pass test env explicitly so it reaches Vitest worker processes.
    env: { NODE_ENV: "test", ...testEnv },
    include: ["tests/**/*.test.ts"],
    // Makes supertest's throwaway servers listen on 127.0.0.1 only (see the file for why).
    setupFiles: ["tests/setup/supertestLoopback.ts"],
    // Integration tests share one Postgres; run files serially to avoid cross-file truncation races.
    fileParallelism: false,
    hookTimeout: 30000,
    testTimeout: 20000,
  },
});
