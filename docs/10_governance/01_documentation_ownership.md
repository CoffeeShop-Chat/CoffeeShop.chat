# Documentation Ownership

## Who Owns This Knowledge Base

The GeoWhisper development team collectively owns this knowledge base. There is no dedicated technical-writer role; the developer who changes code is responsible for updating the corresponding documentation.

The canonical top-level index is [`../main.md`](../main.md). Every document in the `docs/` tree must be reachable from that index. If you add or remove a file, update `main.md` in the same pull request.

## Scope

| Section | Primary owner | Notes |
|---|---|---|
| `00_overview/` | Any team member | Keep in sync with product decisions |
| `01_development/` | Backend / frontend developers | Updated with each architectural change |
| `02_installation/`, `03_hosting/` | DevOps / infra lead | Review after each deployment change |
| `04_database/` | Backend developer who touches schema | Must be updated with every migration |
| `05_operations/`, `06_analytics/` | On-call engineer | Living docs; update after incidents |
| `07_business_process/` | Whoever drives moderation policy | |
| `08_security/` | Security-aware developer or lead | Treat as sensitive; no secrets |
| `09_troubleshooting/` | Any engineer who resolves an issue | Add findings after every major incident |
| `10_governance/` (this section) | Lead developer | Changes require explicit review |

## Proposing Changes

1. Open a pull request that includes both the code change and the updated documentation.
2. For governance documents (this section), request a review from at least one other team member before merging.
3. For corrections to existing docs that do not accompany a code change, a single-line description commit is acceptable.
4. For new pages, add an entry to [`../main.md`](../main.md) under the correct section heading.

## What Belongs Here vs. Elsewhere

- **This `docs/` tree** — authoritative handbook for developers, operators, and future team members.
- **Root-level markdown files** (e.g., `TOS.md`, `SECURITY.md`) — kept for legacy or tooling reasons; prefer the versioned doc in `docs/` and link from the root file if needed.
- **Inline code comments** — for implementation detail; not a substitute for architectural docs.
- **Issue tracker / PR descriptions** — for decisions in flight; once resolved, summarise in the relevant handbook page.
