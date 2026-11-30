# Tier 1 · Plan 1 — Dependency Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear all critical and high `npm audit` vulnerabilities in the web/server `package.json` so the public-facing app has no known-exploitable dependency CVEs, while keeping the build green.

**Architecture:** Two-pass approach. Pass 1 applies the non-breaking `npm audit fix`, which (verified by dry-run) resolves both criticals (`fast-xml-parser`, `protobufjs`) and most highs (`vite`, `ws`, `express`, `jws`, `nodemailer`, `lodash`, `path-to-regexp`, `node-forge`, `undici`, `rollup`, `picomatch`, `express-rate-limit`) without major version jumps. Pass 2 handles the one remaining high that requires a breaking major bump — `drizzle-orm` 0.39 → latest 0.4x (GHSA-gpj5-g38j-94v9, SQL injection via unescaped identifiers) — together with its companions `drizzle-kit` and `drizzle-zod`, behind a strict verification gate.

**Tech Stack:** npm 11, Node 25, Drizzle ORM, esbuild, Vite, `tsc`.

**Verification gate (used after every dependency change — there is no test suite yet; that arrives in Plan 2):**
- `npm run check` (TypeScript, no emit) — must pass with 0 errors.
- `npm run build` — must produce `dist/` with no errors.
- Dev-server smoke — server boots and `/api/health/trivia` responds.

**Mobile note:** `mobile/package.json` has its own audit surface; it is **out of scope for this plan** (separate lockfile, not public-facing server). It is handled in a later Tier 2 dependency pass.

**Scope guard:** This plan only touches `package.json`, `package-lock.json`, and any source changes strictly required to keep `tsc`/build green after the Drizzle major bump. No feature changes.

---

### Task 1: Capture a baseline

**Files:**
- None modified (read-only baseline).

- [ ] **Step 1: Record the current vulnerability count and build state**

Run:
```bash
cd /path/to/GeoWhisper
npm audit 2>/dev/null | tail -1
npm run check && echo "CHECK_OK"
npm run build && echo "BUILD_OK"
```
Expected: a summary line like `50 vulnerabilities (1 low, 35 moderate, 12 high, 2 critical)`, then `CHECK_OK`, then `BUILD_OK`. Record the exact vuln counts — they are the before-number for the final acceptance comparison.

- [ ] **Step 2: Confirm a clean git tree on the working branch**

Run:
```bash
git status --short
git rev-parse --abbrev-ref HEAD
```
Expected: empty `git status` output and branch `chore/technical-scorecard-remediation`. If the branch differs, stop and confirm with the user before proceeding.

---

### Task 2: Apply the non-breaking audit fix

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`

- [ ] **Step 1: Run the non-breaking fix**

Run:
```bash
npm audit fix
```
Expected: output similar to `added N packages, removed M packages, changed K packages`. This must NOT use `--force` (no major bumps in this task).

- [ ] **Step 2: Verify the type check still passes**

Run: `npm run check`
Expected: exits 0, no TypeScript errors. If errors appear, they are almost certainly from a transitive type bump; read the error, fix the offending source line minimally, and re-run until clean. Do not proceed with errors outstanding.

- [ ] **Step 3: Verify the production build still succeeds**

Run: `npm run build`
Expected: Vite client build completes and esbuild writes `dist/index.js`, exit 0.

- [ ] **Step 4: Smoke-test the server boots**

Run:
```bash
npm run dev &
DEV_PID=$!
sleep 8
curl -fsS http://localhost:5000/api/health/trivia && echo " HEALTH_OK"
kill $DEV_PID
```
Expected: a JSON health payload followed by `HEALTH_OK`. (If `PORT` is set in `.env`, use that port instead of 5000.) If the server fails to boot, inspect the error before continuing.

- [ ] **Step 5: Commit the non-breaking fixes**

```bash
git add package.json package-lock.json
git commit -m "chore(deps): npm audit fix — clear critical + non-breaking high CVEs

Resolves fast-xml-parser & protobufjs (critical) and vite, ws, jws,
nodemailer, lodash, path-to-regexp, node-forge, undici, rollup,
express-rate-limit highs via non-major bumps.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Major bump — drizzle-orm (SQL injection CVE)

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Possibly modify: `shared/schema.ts`, `server/storage.ts`, `drizzle.config.ts` (only if the major bump introduces type/API breaks)

**Context — known break points between drizzle-orm 0.39 and 0.4x to check after upgrading:**
- `drizzle-zod` API: `createInsertSchema`/`createSelectSchema` signatures evolved; if `shared/schema.ts` uses refinement callbacks, verify they still type-check.
- `drizzle-kit` config: `drizzle.config.ts` must use the current `defineConfig` shape (`dialect: "postgresql"`, `schema`, `out`, `dbCredentials.url`).
- The `sql` operator and `.where(...)` composition are stable, but custom `sql\`...\`` fragments that interpolate identifiers are exactly what the CVE hardens — re-verify any such fragment in `server/storage.ts`.

- [ ] **Step 1: Determine the current safe latest versions**

Run:
```bash
npm view drizzle-orm version
npm view drizzle-kit version
npm view drizzle-zod version
```
Expected: three version strings (e.g. `drizzle-orm` ≥ `0.45.x`). Record them; use the exact printed versions in the next step.

- [ ] **Step 2: Install the three Drizzle packages together at their latest**

Run (substitute the versions printed in Step 1):
```bash
npm install drizzle-orm@latest drizzle-kit@latest drizzle-zod@latest
```
Expected: install succeeds, `package.json` shows the new versions.

- [ ] **Step 3: Type-check and fix any breaks**

Run: `npm run check`
Expected: exits 0. If there are errors, they will be in `shared/schema.ts`, `server/storage.ts`, or `drizzle.config.ts`. Resolve each minimally against the break points listed in the Context note above, re-running `npm run check` until it exits 0. Do not suppress errors with `any` or `@ts-ignore`.

- [ ] **Step 4: Verify the schema still matches the DB (no destructive diff)**

Run:
```bash
npx drizzle-kit push --dry-run 2>&1 | tee /tmp/drizzle-diff.txt || npx drizzle-kit push --help >/dev/null
```
Expected: either "No changes detected" / an empty diff, or only the migrations already intended elsewhere. **If the dry-run reports unexpected DROP/ALTER statements, STOP** — the bump changed schema inference; reconcile `shared/schema.ts` before any real `db:push`. (If `--dry-run` is unsupported on the installed `drizzle-kit`, inspect the generated SQL via `npx drizzle-kit generate` into a throwaway dir instead and read it.)

- [ ] **Step 5: Build and smoke-test again**

Run:
```bash
npm run build && echo "BUILD_OK"
npm run dev & DEV_PID=$!; sleep 8
curl -fsS http://localhost:5000/api/health/trivia && echo " HEALTH_OK"
kill $DEV_PID
```
Expected: `BUILD_OK` and `HEALTH_OK`.

- [ ] **Step 6: Commit the Drizzle bump**

```bash
git add package.json package-lock.json shared/schema.ts server/storage.ts drizzle.config.ts
git commit -m "chore(deps): bump drizzle-orm/kit/zod to patch SQL-injection CVE (GHSA-gpj5-g38j-94v9)

Major bump from 0.39.x; verified tsc, schema diff, build, and boot smoke.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
(Only `git add` the source files that actually changed; if `shared/schema.ts` etc. were untouched, omit them.)

---

### Task 4: Confirm acceptance and document residual risk

**Files:**
- None modified, except the audit-report note in Step 3.

- [ ] **Step 1: Re-run the audit and confirm zero critical/high**

Run:
```bash
npm audit 2>/dev/null | tail -1
npm audit --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s).vulnerabilities||{};const ch=Object.values(v).filter(x=>x.severity==="critical"||x.severity==="high").map(x=>x.name);console.log("CRITICAL/HIGH REMAINING:",ch.length?ch.join(", "):"none");});'
```
Expected: `CRITICAL/HIGH REMAINING: none`. Moderate/low may remain — that is acceptable for Tier 1.

- [ ] **Step 2: If any critical/high remains, decide and document**

If Step 1 lists any name: run `npm audit` and read its advisory. For each, either (a) apply the specific fix if non-breaking, or (b) if it is an unreachable transitive dep with no fix, record it explicitly in the audit report (Task 4 Step 3) with the advisory ID and why it is not exploitable in this app. Do not leave an undocumented critical/high.

- [ ] **Step 3: Update the audit report scorecard note**

Modify `technical-due-diligence-audit_2026-05-30.md`: in the §6 Dependencies finding, append a dated line: `> 2026-05-30 (Tier 1): npm audit fix + drizzle major bump applied — 0 critical/high remaining; Dependabot/SBOM/license-gate still deferred to Tier 2/3, so this dimension is now ~2 (criticals cleared), not yet 3.`

- [ ] **Step 4: Commit the documentation update**

```bash
git add technical-due-diligence-audit_2026-05-30.md
git commit -m "docs: record Tier 1 dependency remediation outcome in audit report

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W1 — criticals-only portion** (`npm audit fix` + targeted CVE bumps incl. `drizzle-orm`≥0.45). Dependabot, SBOM, and license-check are correctly **excluded** here (spec tags them 🟡/⚪, deferred per the Tier-1 execution decision). Acceptance "`npm audit` reports 0 critical/high" matches spec W1 acceptance.
- **Placeholder scan:** No "TBD/handle edge cases" placeholders. The one adaptive step (Task 3 Step 3, fixing post-bump type breaks) is bounded by an explicit verification gate (`npm run check` → 0) and a concrete list of known Drizzle break points, which is the honest shape of a major dependency bump.
- **Consistency:** Verification commands (`npm run check`, `npm run build`, `/api/health/trivia` smoke) are identical across tasks and match the project's actual `scripts` in `package.json`.
- **Scope:** Standalone and testable on its own (audit-clean + green build). No dependency on the not-yet-built test harness.
