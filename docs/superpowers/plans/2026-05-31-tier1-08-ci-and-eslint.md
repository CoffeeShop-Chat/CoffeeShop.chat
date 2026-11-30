# Tier 1 · Plan 8 — CI Gate + Root ESLint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire everything built in Tier 1 into an enforced merge gate — a GitHub Actions workflow that runs typecheck + lint + build + `npm audit` + the full test suite on every PR — plus a root ESLint config (web/server had none). Red checks block merges, so the gains are durable.

**Architecture:** A single `ci.yml` job (`build-test`) on `ubuntu-latest` with a Postgres 16 **service container**; it pins npm 11 (the lockfile is rejected by the base npm 10), installs, then runs each quality gate as a step. A new flat-config ESLint (`eslint.config.js`) lints `server/`, `client/`, `shared/` — intentionally **lenient to start** (noisy rules as warnings/off so the existing code passes with 0 errors; CI fails only on errors). Branch protection (a GitHub settings change requiring the `build-test` check) is a documented founder action.

**Tech Stack:** GitHub Actions, ESLint v9 (flat config) + typescript-eslint v8, Vitest, Postgres 16.

**Verified context:**
- Remote: `https://github.com/<owner>/<repo>`; `gh` CLI is installed and authed as the repo owner `<owner>`. No `.github/workflows/` and no root ESLint yet; no `lint` script.
- `npm ci` under npm 10 fails on this lockfile (optional/peer-optional drift) — Plan 4's Dockerfile already pins `npm@11.6.2` for the same reason. CI must do likewise.
- Tests need a real Postgres + schema. Locally `vitest.config.ts` reads `.env.test` for the worker `DATABASE_URL`; in CI there is no `.env.test`, so the workflow must write one. `drizzle.config.ts` / `drizzle-kit push` read `process.env.DATABASE_URL`.
- Current local gates all pass: `npm run check` (tsc) exit 0, `npm run build` OK, `npm test` 23 passed/0 skipped, `npm audit` shows 0 critical/high (9 moderate).
- The codebase is large and was never linted (server `routes.ts` ~3800 lines, many `(req as any)` casts, `client/src/components/ui/**` is generated shadcn). A strict ESLint would emit hundreds of errors and block all merges — so the initial config is deliberately lenient.

**Scope guard:** CI + ESLint config + branch-protection docs only. No app code changes (other than trivial lint-driven fixes if any are needed to reach 0 errors — prefer downgrading a noisy rule to a warning over editing legacy code). Keep all existing gates green.

---

## File Structure

- Modify `package.json` / `package-lock.json` — ESLint dev deps + `lint` script.
- Create `eslint.config.js` — lenient flat config.
- Create `.github/workflows/ci.yml` — the gate.
- Create `docs/01_development/07_ci_and_branch_protection.md` — CI overview + the branch-protection founder step.
- Modify `technical-due-diligence-audit_2026-05-30.md` — §2 + §3 notes.

---

### Task 1: Root ESLint (lenient flat config, green on current code)

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `eslint.config.js`

- [ ] **Step 1: Install ESLint + typescript-eslint**

Run:
```bash
cd /path/to/GeoWhisper
npm install -D eslint @eslint/js typescript-eslint globals
```
Expected: all four in devDependencies.

- [ ] **Step 2: Create `eslint.config.js` (flat config, non-type-checked, lenient)**

```js
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    // Not linted: build output, deps, the RN app (own ESLint), generated/vendored,
    // config files, and shadcn UI primitives (generated — too noisy to lint usefully).
    ignores: [
      "dist/**",
      "node_modules/**",
      "mobile/**",
      "coverage/**",
      "attached_assets/**",
      "**/*.config.{js,ts,mjs,cjs}",
      "client/src/components/ui/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      // Intentionally lenient for a large, previously-unlinted codebase. These are
      // downgraded so the gate is GREEN today and can be tightened incrementally.
      // High-value correctness rules from the recommended sets stay as ERRORS.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "warn",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/ban-ts-comment": "warn",
      "no-empty": "warn",
      "no-constant-condition": ["warn", { checkLoops: false }],
      "prefer-const": "warn",
    },
  },
);
```

- [ ] **Step 3: Add the `lint` script**

In `package.json` `scripts`, add:
```json
"lint": "eslint ."
```

- [ ] **Step 4: Run ESLint and drive ERRORS to zero**

Run: `npm run lint`
Goal: **0 errors** (warnings are fine — they don't fail CI). If errors remain:
- For a noisy/stylistic rule firing across legacy code, downgrade it to `"warn"` (or `"off"`) in the `rules` block above — document intent with the existing comment.
- Only hand-fix a genuine bug ESLint surfaces (e.g. a real `no-dupe-keys`, `no-unreachable`, `no-undef`); do NOT mass-edit legacy code to satisfy style rules.
Re-run until `npm run lint` exits 0. Record which rules you downgraded and why.

- [ ] **Step 5: Confirm the other gates still pass**

Run:
```bash
npm run check && echo CHECK_OK
npm run build && echo BUILD_OK
npm test 2>&1 | tail -3
```
Expected: `CHECK_OK`, `BUILD_OK`, 23 passed/0 skipped.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json eslint.config.js
git commit -m "chore(lint): add root ESLint flat config (lenient baseline) + lint script

Web/server had no linter. Starts lenient (noisy rules as warnings) so it's green on
the existing code; tighten incrementally. Errors fail CI; warnings don't.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: GitHub Actions CI workflow

**Files:**
- Create: `.github/workflows/ci.yml`

- [ ] **Step 1: Create the workflow**

```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]

jobs:
  build-test:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: postgres
          POSTGRES_DB: geowhisper_test
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U postgres"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 12
    env:
      DATABASE_URL: postgresql://postgres:postgres@localhost:5432/geowhisper_test
      NODE_ENV: test
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      # The lockfile requires npm 11 (npm 10 rejects optional/peer-optional drift).
      - run: npm install -g npm@11.6.2
      - run: npm ci
      - name: Type check
        run: npm run check
      - name: Lint
        run: npm run lint
      - name: Build
        run: npm run build
      - name: Audit (fail on high or critical)
        run: npm audit --audit-level=high
      - name: Prepare test database
        run: |
          echo "DATABASE_URL=${DATABASE_URL}" > .env.test
          npx drizzle-kit push
      - name: Test
        run: npm test
```

- [ ] **Step 2: Validate the YAML parses**

Run:
```bash
python3 -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml')); print('YAML_OK')"
```
Expected: `YAML_OK`.

- [ ] **Step 3: Confirm each gate command the workflow runs passes locally**

(The workflow itself only executes once pushed to GitHub; verify its commands locally now.) Run:
```bash
npm run check && npm run lint && npm run build && npm audit --audit-level=high && echo ALL_GATES_OK
```
Expected: `ALL_GATES_OK` (audit must exit 0 — we have 0 high/critical). `npm test` was already confirmed in Task 1.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: add GitHub Actions gate (typecheck, lint, build, audit, tests on PR)

Postgres service container for integration tests; pins npm 11 for the lockfile.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Branch-protection docs + record outcome

**Files:**
- Create: `docs/01_development/07_ci_and_branch_protection.md`
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Write the CI / branch-protection doc**

Create `docs/01_development/07_ci_and_branch_protection.md`:
```markdown
# CI & Branch Protection

## CI (`.github/workflows/ci.yml`)
On every pull request (and push to `main`), the `build-test` job runs, against a Postgres
service container:
1. `npm ci` (npm pinned to 11 — the lockfile is rejected by npm 10)
2. `npm run check` — TypeScript
3. `npm run lint` — ESLint (errors fail; warnings allowed)
4. `npm run build` — Vite + esbuild
5. `npm audit --audit-level=high` — fails on any high/critical dependency vuln
6. `drizzle-kit push` + `npm test` — integration tests against the service DB

A red check should block merges (see below).

## Branch protection (one-time founder action)
Requiring the `build-test` check before merge is a GitHub *settings* change. Run this once
(the repo owner, with `gh` authenticated). It only takes effect after the workflow has run
at least once on a PR (so the `build-test` check context exists). On a private repo this
requires a plan that supports branch protection.

```bash
gh api -X PUT repos/<owner>/<repo>/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["build-test"] },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null
}
JSON
```
- `strict: true` — branches must be up to date with `main` before merging.
- `enforce_admins: false` — the owner can still merge in an emergency (set `true` to gate admins too).
- `required_pull_request_reviews: null` — no human reviewer required (solo maintainer). Add a review requirement here once there's a second maintainer (see the key-person risk in the DD audit).

Verify: `gh api repos/<owner>/<repo>/branches/main/protection` should show the required check.
```

- [ ] **Step 2: Append the §3 and §2 audit notes**

In `technical-due-diligence-audit_2026-05-30.md`, in "### 3. CI/CD & Deployment", append:
```
> 2026-05-31 (Tier 1 · Plan 8): Added a GitHub Actions gate (build-test): npm ci (npm 11) →
> typecheck → ESLint → build → `npm audit --audit-level=high` → drizzle-kit push + full test
> suite, on every PR, with a Postgres service container. Branch protection requiring the
> build-test check is documented as a one-time founder action (docs/01_development/07...).
> CI/CD now ~3 (bad merges blocked once protection is enabled). Automated prod deploy/rollback
> remains a 🟡 follow-up tied to host selection.
```
In "### 2. Code Quality", append:
```
> 2026-05-31 (Tier 1 · Plan 8): Added a root ESLint flat config (web/server previously had
> none), wired into CI. Intentionally lenient (noisy rules as warnings) so it's green on the
> existing code; errors fail CI. Incremental tightening is a follow-up.
```

- [ ] **Step 3: Commit**

```bash
git add docs/01_development/07_ci_and_branch_protection.md technical-due-diligence-audit_2026-05-30.md
git commit -m "docs: CI + branch-protection guide; record Tier 1 CI/ESLint outcome

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W9** — root ESLint, a CI workflow running typecheck + lint + build + audit + tests on every PR, and branch protection (documented founder step). Automated prod deploy/rollback is correctly left as a 🟡 follow-up (host-dependent).
- **Placeholder scan:** Workflow, ESLint config, and docs are complete and literal. Task 1 Step 4's "downgrade noisy rules to reach 0 errors" is a bounded, explicit tuning loop (the goal — green gate, tighten later — is stated), not a placeholder.
- **Consistency:** The npm 11 pin matches the Dockerfile (Plan 4). The CI `DATABASE_URL` + `.env.test` write feeds the same vitest worker mechanism used locally. The branch-protection `contexts: ["build-test"]` matches the workflow job name exactly. `npm audit --audit-level=high` aligns with Plan 1's outcome (0 high/critical).
- **Scope:** No app-logic changes (lint reaching 0 errors is achieved by rule-tuning, not legacy edits). The real CI execution is validated when the branch is pushed / the PR opens (the finishing step); every gate command is verified to pass locally here.
