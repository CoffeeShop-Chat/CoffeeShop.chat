# Discovery variety, server part: implementation plan

> **For agentic workers:** use superpowers:executing-plans. Written for inline execution in the
> session that made it, so tasks give interfaces and test cases rather than full code.

**Goal:** `GET /api/users/active` rotates daily, widens when few people are near, and never
reveals an exact distance.

**Architecture:** three small modules with one job each, joined in the route. Order and widening
are pure; only `aroundDiscovery.ts` reads the database.

**Spec:** `docs/superpowers/specs/2026-12-25-discovery-variety-design.md`

## Global constraints

- Constants: at least 20 people; 48 people on the first page; 30 best, 10 newcomers, 8 random;
  strong match 30%; badge shift 0.25; newcomer 1 to 7 days; 24-hour window; 30-second snapshot.
- Additive API only. `API_VERSION` stays 1. No new dependency, table or environment variable.
- The bands are `under10`, `under50`, `under100`, `over100`.
- The server release must not reach production before the web part: the current web page prints
  the new `distance` of 10 as "10.0 km".

### Task 1: Distance bands
Modify `server/locationPrivacy.ts`; test `tests/unit/locationPrivacy.test.ts`.
- Produces `distanceBand(km: number | null): DistanceBand | null` and
  `bandDistance(band): number | null`.
- [ ] Test each edge (10, 10.01, 50, 50.01, 100, 100.01), 0 and null; implement; commit.

### Task 2: Order
Create `server/discoveryOrder.ts`; test `tests/unit/discoveryOrder.test.ts`.
- Produces `orderPeople(people, seed)`, `mixFirstPage(ordered, seed)`,
  `dailySeed(viewerId, now)`, `isNewcomer(createdMs, now)`.
- [ ] Test: same day stable; other day and other viewer differ; nobody lost or repeated; badge
  helps only inside its group; mix 30/10/8 and fallback; newcomer age limits. Implement; commit.

### Task 3: Widening
Create `server/aroundDiscovery.ts`; test `tests/unit/aroundDiscovery.test.ts`.
- Produces `stepOf(row, viewer, km)` (2 to 5), `widen(nearbyCount, people)` and
  `loadAround()` (24-hour snapshot without bots, banned, safety-held or ghost accounts).
- [ ] Test: stops at the step that reaches 20; empty at 20 or more; no-location viewer gets
  step 5 only. Implement; commit.

### Task 4: Route
Modify `server/storage.ts` (`isNewcomer` on candidates), `server/routes.ts` (both endpoints),
`shared/schema.ts` (`distanceBand`, `section`). Test `tests/integration/discoveryVariety.test.ts`.
- [ ] Test: section and band per person; no `lastActive` in `around`; hidden, ghost, banned and
  bot accounts absent; interest filter; 48 limit; failed snapshot gives `nearby`; matches
  endpoint bands. Implement; update tests that pinned exact distance; commit.

### Task 5: Documentation and legal text
API page, feature overview, roadmap, privacy page section 9, repo structure, `CLAUDE.md`,
`PRIVACY.md`, `TOS.md`. Then run `npm run check`, `npm run lint` and `npm test`.
