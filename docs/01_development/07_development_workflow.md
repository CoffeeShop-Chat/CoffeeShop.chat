# Development Workflow

---

## Branching strategy

The repository uses a single long-lived branch:

- `main` — the integration branch. All work lands here.

Feature work is done in short-lived topic branches (e.g. `feature/mobile-notifications`, `fix/csrf-token-refresh`) and merged back into `main` via pull requests. Branch protection and the required CI status check are documented in [CI and Branch Protection](./08_ci_and_branch_protection.md).

---

## npm scripts

All scripts are defined in the root `package.json` and run from the repository root with `npm run <script>`.

### Core development scripts

| Script | Command | Description |
|--------|---------|-------------|
| `npm run dev` | `NODE_ENV=development tsx server/index.ts` | Start the full-stack dev server on port 5000. Vite HMR is enabled for the React client. |
| `npm run build` | `vite build && esbuild server/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist` | Build the React client into `dist/public/` and bundle the Express server into `dist/index.js`. |
| `npm start` | `NODE_ENV=production node dist/index.js` | Run the production build. Requires `npm run build` to have been run first. |
| `npm run check` | `tsc` | Type-check the entire project without emitting files. Run this before committing. |
| `npm run lint` | `eslint .` | Lint the web/server codebase using the flat config (`eslint.config.js`). Lenient baseline — errors fail, warnings are allowed. |
| `npm test` | `vitest run` | Run the full test suite once against the `geowhisper_test` database. |
| `npm run test:watch` | `vitest` | Run the test suite in watch mode. |
| `npm run db:push` | `drizzle-kit push` | Apply the Drizzle ORM schema (`shared/schema.ts`) to the database. Use after modifying the schema. |

### Trivia data scripts

These scripts operate on the trivia question bank in the database. Run them after `npm run dev` has established a working `DATABASE_URL`.

| Script | Command | Description |
|--------|---------|-------------|
| `npm run seed:trivia` | `tsx server/seedTriviaQuestions.ts` | Seed the database with a built-in set of trivia questions. Useful for a first-time setup or local development. |
| `npm run ensure:trivia` | `tsx scripts/ensure-trivia-questions.ts` | Check that a minimum number of questions exist; seeds if below threshold. Safe to run repeatedly. |
| `npm run fetch:trivia` | `tsx server/fetchTriviaFromAPI.ts` | Fetch trivia questions from the Open Trivia Database API and import them. |
| `npm run fetch:trivia:max` | `tsx server/fetchTriviaFromAPI.ts --max` | Fetch the maximum number of questions from Open Trivia DB. |
| `npm run fetch:food` | `tsx server/fetchTriviaFromTheTriviaAPI.ts` | Fetch food-category trivia questions from The Trivia API. |
| `npm run fetch:all` | `npm run fetch:trivia:max && npm run fetch:food` | Fetch all question sources in sequence. |
| `npm run trivia:stats` | `tsx server/triviaImportStats.ts` | Print statistics about the current trivia question bank (counts by interest, difficulty, and active status). |

---

## TypeScript checking

Run `npm run check` at any time to verify the full project compiles cleanly:

```bash
npm run check
```

This invokes `tsc` with `noEmit`. All type errors must be resolved before a PR is merged. The check covers:
- `server/` TypeScript
- `client/src/` TypeScript / TSX
- `shared/` TypeScript
- Path aliases (`@shared/*`, `@/*`)

The mobile app (`mobile/`) has its own `tsconfig.json` and must be checked separately from within the `mobile/` directory:

```bash
cd mobile
npx tsc --noEmit
```

---

## Linting

```bash
npm run lint
```

Runs ESLint (`eslint .`) with the flat config in `eslint.config.js`. The web and server code previously had no linter; the baseline is intentionally lenient — lint **errors** fail the build, **warnings** are allowed.

---

## Testing

```bash
scripts/setup-test-db.sh   # one-time: provision the geowhisper_test database
npm test                   # run all tests once (vitest run)
npm run test:watch         # watch mode
```

Tests are written with [Vitest](https://vitest.dev) + supertest (config in `vitest.config.ts`) and live in `tests/` (unit, integration, helpers). Integration tests import the Express app via the `createApp()` factory in `server/app.ts`, so routes are exercised against a real database — the dedicated `geowhisper_test` DB, never your dev database. A guarded `resetDb()` helper refuses to run unless it is pointed at the test DB.

Two guards keep the suite from failing at random (both found on 2026-12-09; before them a random test failed in roughly one local run in three, and about one CI run in fifty):

- **`resetDb()` runs its `TRUNCATE` again after a deadlock.** Some routes start work they do not wait for — the DuelBot's turn after `POST /api/duels` is the known one. That work can still be inside a transaction when the next test empties the tables, and the two can deadlock (Postgres error `40P01`). When the `TRUNCATE` is the side Postgres aborts, `resetDb()` repeats it, up to five times. Pinned by `tests/integration/resetDbDeadlock.test.ts`, which builds the deadlock on purpose. The left-over work itself is not stopped: a "DuelBot turn failed: Duel not found" line in test output is expected.
- **supertest's throwaway servers listen on `127.0.0.1` only** (`tests/setup/supertestLoopback.ts`, loaded through `setupFiles` in `vitest.config.ts`). By itself supertest listens on every address with a port the system picks and then calls `127.0.0.1:<port>`; macOS will pick a port that another program on the machine already holds on `127.0.0.1` alone (an editor helper, a VPN client, a debugger), and that program answers the request instead of the app — a `401` or `404` from nowhere. The setup file relies on how Node resolves the host passed to `listen()`; if a Node upgrade changes that, every supertest request fails at once with a message naming the file. Pinned by `tests/unit/supertestLoopback.test.ts`.

The suite (~23 tests) covers the anonymous-session lifecycle, CSRF enforcement, authorization/sanitization of `/api/users/:id`, password-reset session invalidation, GDPR export/erasure, and the request-id + `/api/health` plumbing.

### Live end-to-end feature harness

For broader, real-world coverage there is a live harness at `scripts/e2e/` (run with `bash scripts/e2e/run.sh`). Unlike the Vitest suite, it boots the actual server against the `geowhisper_test` DB, seeds **50 anonymous users + 1 super_admin + 2 moderators** directly in the database (with known session tokens, bypassing per-IP signup limits), and then drives every feature group over real **HTTP + WebSocket + CSRF**: onboarding, profile/location, posts (local + global feeds), comments, DMs, favorites, ignore, ratings, reports, push registration, trivia/SupportBot DM flows, rate-limiting, the full admin moderation surface (login, ban/unban, report actions, trivia + support CRUD, logout), and GDPR export/erasure — plus negative tests (missing CSRF → 403, IDOR → 403/404, invalid session → 401). Results are written to `scripts/e2e/REPORT.md`.

Notes: the orchestrator enables the PostGIS extension on the test DB (location matching uses `ST_DWithin`/`geography`); rate-limited features are exercised with a representative subset (under the cap) while the limiter itself is verified as a feature. The harness is run manually (not part of CI).

---

## Continuous integration

Every pull request runs the `build-test` job in `.github/workflows/ci.yml`, which executes, in sequence:

1. `npm run check` (type-check)
2. `npm run lint`
3. `npm run build`
4. `npm audit --audit-level=high`
5. `npm test`

This check is required for merge — see [CI and Branch Protection](./08_ci_and_branch_protection.md) for the branch-protection configuration.

---

## Docs-as-code rule

Documentation in `docs/` is part of the codebase. Every pull request that changes:

- API endpoints (adding, removing, or changing behaviour) — update `docs/01_development/06_api_and_websocket.md`
- Backend service modules — update `docs/01_development/03_backend.md`
- Frontend routing or component structure — update `docs/01_development/04_frontend.md`
- Environment variables — update `docs/01_development/01_local_setup.md`
- Database schema — update `docs/04_database/` (if present)
- Mobile app screens or navigation — update `docs/01_development/05_mobile_app.md`

Documentation PRs do not need to include code changes, but code PRs that affect documented areas must include corresponding doc updates in the same commit. Reviewers should treat missing documentation updates the same as missing tests.

---

## Local development checklist

Before opening a pull request (the CI `build-test` job enforces 1–3 and 5):

1. `npm run check` passes with zero errors.
2. `npm run lint` passes (no lint errors).
3. `npm test` passes (provision the test DB first with `scripts/setup-test-db.sh`).
4. The dev server (`npm run dev`) starts cleanly and the browser UI loads.
5. `npm run build` succeeds and `npm audit --audit-level=high` reports no high/critical advisories.
6. If schema changes were made: `npm run db:push` was run against a local database and the migration SQL in `migrations/` is up to date.
7. If trivia data features were touched: `npm run trivia:stats` shows expected question counts.
8. Relevant `docs/` files are updated (see docs-as-code rule above).
