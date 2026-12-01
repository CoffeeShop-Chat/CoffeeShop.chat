# CI & Branch Protection

## CI (`.github/workflows/ci.yml`)
On every pull request (and push to `main`), the `build-test` job runs, against a PostGIS
service container (`postgis/postgis:16-3.4`, the same image as production):
1. `npm ci` (npm pinned to 11 — the lockfile is rejected by npm 10)
2. `npm run check` — TypeScript
3. `npm run lint` — ESLint (errors fail; warnings allowed)
4. `npm run build` — Vite + esbuild
5. `npm audit --audit-level=high` — fails on any high/critical dependency vuln
6. `CREATE EXTENSION postgis` + `drizzle-kit push` + `npm test` — integration tests against the service DB

The steps run in order and stop at the first failure, so a red audit step (5) means the
tests (6) never run. That hid a broken test environment from July to December 2026: the
service was plain `postgres:16`, the GPS feed queries need PostGIS, and one feed test failed
the first time the suite actually ran in CI. Keep the audit step green.

A red check should block merges (see below).

> **Note on the audit gate (step 5):** it is intentionally a *hard* gate — a new high/critical
> advisory will fail CI even on a PR that didn't touch dependencies, blocking the merge until
> someone bumps the affected package. That is deliberate (forces attention on real security
> issues) and tolerable for a solo, low-PR-volume repo. If PR volume grows and this becomes
> noisy, move the audit to a scheduled workflow (`on: schedule:`) that notifies instead of
> blocking, or add `continue-on-error: true` to the audit step. (Dependabot, deferred to Tier 2,
> will eventually own routine dependency bumps.)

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
