# Discovery variety: design

Date: 2026-12-25
Status: approved by the founder on 2026-12-25. Server and web implemented; app to follow.

## Problem

People who stay in one area see the same people every day. There are two causes:

- **Busy area.** The order is fixed (badge, match, distance), so the same people hold
  the first page. Neither client asks for a second page.
- **Quiet area.** Everyone available is already shown. No reordering can help.

Related: cards show distance to 0.1 km. The ~1.1 km grid hides the exact spot, but someone
who fakes their position from several places can still work out a neighbourhood.

## Decisions

- Design for busy and quiet areas equally.
- No distance selector: a narrow one singles out people close by.
- If 300 km holds too few people, show people from anywhere.
- Ignore stays a safety tool. "Not now" and a daily question are out of scope.
- Claude Design designs all new UI before any UI code is written.

## 1. Who is in the list

`nearby` is today's rule, unchanged: the person's city or a 50 km GPS radius, active in the
last hour, not in ghost mode, capped at the 500 most recently active per source.

If fewer than `DISCOVERY_MIN_PEOPLE` (20) people remain after removing the viewer, hidden
people, bots and anyone outside the interest filter, the list is widened. Steps are added in
order until the total reaches 20. The last step may leave it below 20.

| Step | Area | Active within |
|---|---|---|
| 1 | nearby (today's rule) | 1 hour |
| 2 | 50 km, or the same city | 24 hours |
| 3 | 100 km | 24 hours |
| 4 | 300 km | 24 hours |
| 5 | anywhere, including people with no location | 24 hours |

- A viewer with no location goes from step 1 (people with no location) to step 5.
- People from step 1 have section `nearby`; all others have section `around`.
- The complete list, both sections, holds at most 48 people when it has been widened, so
  `around` never becomes a worldwide directory. A nearer step always comes first.
- Everyone from the step that reaches 20 is eligible, up to that limit.

**Source.** Widening uses a second in-memory snapshot, built like `RecentDiscovery`: the 4,000
most recently active people of the last 24 hours, reloaded at most every 30 seconds. Quiet
areas therefore cost no extra query per viewer. `getDiscoveryProfiles` still reads live rows,
so ghost mode and deletion apply at once.
Bots, banned accounts and accounts on a safety hold are left out of this snapshot: today the
one-hour window drops them, and a 24-hour one would keep listing them for a day. Other changes
appear within 30 seconds. If it fails to load, the response contains `nearby` only.

## 2. Order

A pure module, `server/discoveryOrder.ts`, takes candidates, viewer id and date, and returns
the full order. It has no database access.

1. **Match groups:** strong (30% or more), some (1-29%), none (0%).
2. **Daily shuffle:** within a group, order by a hash of (UTC date, viewer id, candidate id).
   It is stable for the day, differs per viewer and stores nothing. The day changes at
   06:00 in Dhaka.
3. **Badges:** an active badge moves a person up within their group (0.25 off a 0-1 hash
   value). It no longer places them above everyone.
4. **First 48 people of `nearby`:** 30 best in that order, 10 newcomers and 8 random people
   from the rest, mixed as five best then three others. Unused places go to the next best.
   With 48 or fewer people, everyone is shown in the normal order.
5. **Newcomers** are accounts 1 to 7 days old. The first day is skipped so that fresh spam
   accounts get no reserved place. Nobody is labelled a newcomer.
6. Everyone else follows in the normal order, for later pages.
7. `around` is ordered by step, then by the same groups and shuffle.

TriviaBot and SupportBot stay in positions 1 and 2. Exact distance is never used for order.

## 3. Distance bands

`server/locationPrivacy.ts#distanceBand` turns the snapped distance into a band:

| Band | Distance | Label | `distance` for installed apps |
|---|---|---|---|
| `under10` | up to 10 km | under 10 km | 10 |
| `under50` | over 10 to 50 km | 10-50 km | 50 |
| `under100` | over 50 to 100 km | 50-100 km | 100 |
| `over100` | over 100 km | over 100 km | null |
| null | nothing to measure | no label | null |

- The exact number never leaves the server.
- `GET /api/matches` returns distance too. No current client calls it, but it gets the same
  treatment, otherwise it would be a way around the bands.
- The feed returns no distance, so it needs no change.
- Installed apps show "10km away". For `over100` they show their existing no-distance text.
- **Limit:** crossing a band edge still reveals something. Bands plus the limit of 10
  location changes an hour make locating someone much slower, not impossible.

## 4. API

`GET /api/users/active` keeps its path, parameters and pagination. Each user gains
`distanceBand` and `section` (`nearby` or `around`). These are additions, so `API_VERSION`
does not change.

`lastActive` is null for everyone in `around`. Without this, the response would reveal when
someone was last here even though the screen does not.

## 5. Clients (after the design is approved)

- Web and mobile show the `around` heading, band labels and "Load more" (50 at a time).
- People are de-duplicated by id across pages, because someone can become active between
  two requests.
- The refresh reloads the pages already open and does not close them.
- The mobile filter sheet offers distance, age and gender, which the server ignores. Remove
  the distance field. Age and gender are a separate decision.
- The web empty text says "Widen your radius", which is not possible. Replace it.

## 6. Order of work

1. `fix/launch-test-findings` merges first (done, public PR #63).
2. **Server PR:** sections 1 to 4. Installed clients benefit without an update, though they
   show `around` people without a heading until step 3. Deploy it together with the web part:
   the current web page would print the banded distance as "10.0 km".
3. **Web and mobile PRs**, from the approved design.

## 7. Tests

- **Unit, order:** stable within a day, different on another day and for another viewer; no
  one lost or repeated; badge effect stays inside a group; 30/10/8 mix and its fallback;
  accounts under 1 day and over 7 days get no newcomer place.
- **Unit, bands:** each edge, and null.
- **Integration, widening:** each step runs only when needed; 20 or more nearby adds nobody;
  hidden, ghost and deleted people never appear; the interest filter applies to every step;
  a viewer with no location; the 48 limit; a failed snapshot returns `nearby`.
- **Integration, privacy:** no response contains an exact distance or an `around` person's
  `lastActive`; order does not follow exact distance.
- Existing badge, capacity and discovery tests are updated for the new order.

## 8. Documentation and legal text

- Update the API page, feature overview, roadmap, privacy page section 9 and `CLAUDE.md`.
- `TOS.md` 4.1 and `PRIVACY.md` say displayed distance is snapped to a ~1.1 km grid. It
  should now say broad ranges are shown.
- The privacy text must also say that people outside the area may see a profile, for up to 24
  hours after its last activity. **Founder decision (2026-12-25):** update the policy with the
  release, without advance notice, because there are no existing users yet.

## Not measured

The numbers 20, 48, 30/10/8, 30% and 24 hours are starting points, not results from real use.
They are constants in one place so they can be adjusted after launch.
