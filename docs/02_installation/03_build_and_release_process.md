# Build and Release Process

## Overview

The build produces two independent artifacts from a single `npm run build` invocation:

| Step | Tool | Input | Output |
|---|---|---|---|
| Client bundle | Vite + `@vitejs/plugin-react` | `client/` | `dist/public/` |
| Server bundle | esbuild | `server/index.ts` | `dist/index.js` |

Both artifacts must be present before `npm start` will run successfully.

---

## Build Command

```bash
npm run build
```

This is defined in `package.json` as:

```json
"build": "vite build && esbuild server/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist"
```

The two tools run sequentially. If Vite fails, esbuild does not run.

---

## Client Build (Vite)

Vite reads `vite.config.ts`. Key configuration facts:

- **Root:** `client/` — Vite treats `client/index.html` as the entry point.
- **Output:** `dist/public/` — `emptyOutDir: true` wipes this directory on each build.
- **Path aliases:** `@` → `client/src`, `@shared` → `shared/`.
- **GA4 injection:** A custom `html-transform` plugin replaces `%VITE_GA4_MEASUREMENT_ID%` in the HTML template with the literal value from `vite.config.ts` (currently `G-XXXXXXXXXX`). This means the GA4 ID is baked in at build time regardless of the runtime env var.
- **No Replit plugins:** The former `@replit/*` Vite plugins (including `vite-plugin-cartographer`) have been removed; the build is platform-neutral.
- **Asset hashing:** Vite appends content hashes to JS and CSS filenames. The server sets `Cache-Control: public, max-age=31536000, immutable` for these versioned files and for the fonts the build emits (`cacheControlFor()` in `server/staticServing.ts`).

A representative build output (from `DEPLOYMENT_SUMMARY.md`):

```
HTML:  0.69 kB
CSS:   81.04 kB  (14.14 kB gzipped)
JS:   539.62 kB  (160.88 kB gzipped)
```

---

## Server Build (esbuild)

```bash
esbuild server/index.ts \
  --platform=node \
  --packages=external \
  --bundle \
  --format=esm \
  --outdir=dist
```

Key flags:

| Flag | Effect |
|---|---|
| `--platform=node` | Targets Node.js; disables browser polyfills |
| `--packages=external` | All `node_modules` are excluded from the bundle (loaded at runtime) |
| `--bundle` | Traverses and inlines local imports (TypeScript source files under `server/`, `shared/`) |
| `--format=esm` | Output is ES module format (`type: "module"` in `package.json`) |
| `--outdir=dist` | Emits `dist/index.js` |

The resulting `dist/index.js` is approximately 74 kB. Because `--packages=external` is used, `node_modules` must be present at runtime alongside the bundle.

---

## Continuous Integration

Every pull request runs the `build-test` job in `.github/workflows/ci.yml`, which executes typecheck, lint, build, `npm audit --audit-level=high`, and the test suite against a Postgres service container (npm pinned to 11). This gates merges regardless of the eventual production host. Branch protection enforcing the check is a documented founder action (pending). See [CI and Branch Protection](../01_development/08_ci_and_branch_protection.md).

---

## Trivia Seeding on First Deploy

`npm run ensure:trivia` (`tsx scripts/ensure-trivia-questions.ts`) is an idempotent check: if the trivia questions table is empty it seeds the database; otherwise it exits immediately. This guards against a cold-start deployment where the database is fresh. It is typically run after `npm run build` as part of a release (the Docker `migrate` job and `deploy.sh` cover schema application separately).

---

## Build Verification

`deploy.sh` performs explicit checks after `npm run build`:

```bash
if [ ! -f "dist/index.js" ]; then
  echo "Error: Build failed - dist/index.js not found"
  exit 1
fi

if [ ! -d "dist/public" ]; then
  echo "Error: Build failed - dist/public not found"
  exit 1
fi
```

The server itself also verifies `dist/public` on startup and throws a descriptive error if the directory is absent.

---

## Recommended Release Steps

The following sequence matches what `deploy.sh` automates for a VM deployment (CI already runs the typecheck/lint/test gates on the PR):

1. **Verify Node version** — Use Node 24 LTS with npm 11.
2. **Install dependencies** — `npm ci --only=production` for a clean, locked install (npm 11).
3. **Type-check** — `npm run check` (runs `tsc --noEmit`). Fix any errors before proceeding.
4. **Apply database migrations** — `npm run db:push`.
5. **Build** — `npm run build`. Confirm `dist/index.js` and `dist/public/` are present.
6. **Seed trivia (if needed)** — `npm run ensure:trivia` (no-op if questions already exist).
7. **Start** — `npm start` or hand off to the process manager.

For the container path, the equivalent is `docker compose up --build` (the `migrate` service applies the schema before the app starts) — see [Running with Docker](../03_hosting/05_running_with_docker.md).

---

## TypeScript Configuration

TypeScript compilation is governed by `tsconfig.json`. The `npm run check` script runs `tsc` without emitting files — it is a type-only lint gate. Actual transpilation is handled by `esbuild` (server) and `vite` (client), both of which strip types without checking them. Always run `npm run check` before shipping to catch errors these faster tools would silently ignore.

---

## Cleaning the Build

There is no dedicated `clean` script. Remove artifacts manually:

```bash
rm -rf dist
```

Vite's `emptyOutDir: true` already wipes `dist/public/` on each build. The `dist/index.js` server bundle is overwritten by esbuild on each run.
