# Documentation Update Process

## The Core Rule

Documentation is part of the code. Every pull request that changes observable behaviour must include an update to the relevant document in `docs/`. A PR that changes server-side matching logic without updating `01_development/03_backend.md` (or the relevant overview) is incomplete.

## Workflow

1. **Identify the affected document** before you start coding. If no document covers the area you are changing, create one and add it to [`../main.md`](../main.md).
2. **Write the doc update alongside the code change** in the same branch. Do not defer it to a follow-up commit.
3. **Keep `../main.md` current.** When you add a new page, add a line to the appropriate section in `../main.md`. When you delete a page, remove the link. The index must never point to a file that does not exist.
4. **Use relative links.** Cross-links between pages in `docs/` must be relative (e.g., `../08_security/01_security_baseline.md`), not absolute paths or external URLs, so they work both in a browser and in local tooling.
5. **Request a peer review** for any changes to `10_governance/` or `08_security/`. A single reviewer sign-off is sufficient for a small team.

## Secrets and Sensitive Values

Never commit passwords, tokens, private keys, session secrets, or production connection strings into any documentation file. Use clearly labelled placeholders:

```
DATABASE_URL=<DATABASE_URL>
SESSION_SECRET=<SESSION_SECRET>
FIREBASE_PROJECT_ID=<FIREBASE_PROJECT_ID>
```

If you find a secret already committed, treat it as compromised, rotate it immediately, and then purge the commit from history.

## Single Source of Truth

Prefer one authoritative page over repeated instructions spread across multiple files.

- If two documents need to describe the same process, put the full description in the most logical location and use a one-line cross-link in the other: *"See [Local Setup](../01_development/01_local_setup.md) for full installation steps."*
- The `docs/` tree is the source of truth. Root-level markdown files (e.g., `QUICK_START.md`) should be brief entry points that link into `docs/`.

## Keeping Docs Accurate Over Time

- After an incident or a major debugging session, add findings to [`../09_troubleshooting/01_common_issues.md`](../09_troubleshooting/01_common_issues.md) or [`../09_troubleshooting/02_recovery_checklist.md`](../09_troubleshooting/02_recovery_checklist.md).
- When a feature is removed or changed, update the corresponding doc and mark any retired behaviour as such (or delete it). Stale docs are worse than no docs.
- Review the full `docs/` tree at least once per major release to catch drift between code and documentation.

## Ownership Reference

For a list of which section each team member is primarily responsible for, see [Documentation Ownership](./01_documentation_ownership.md).
