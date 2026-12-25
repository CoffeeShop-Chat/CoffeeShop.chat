import { describe, expect, it } from "vitest";
import { dailySeed, isNewcomer, mixFirstPage, orderPeople, type Orderable } from "../../server/discoveryOrder";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 25, 12);
const person = (n: number, values: Partial<Orderable> = {}): Orderable =>
  ({ id: `person-${n}`, matchPercentage: 0, hasBadge: false, isNewcomer: false, ...values });
const crowd = (n: number, values: (i: number) => Partial<Orderable> = () => ({})) =>
  Array.from({ length: n }, (_, i) => person(i, values(i)));
const ids = (people: Orderable[]) => people.map((p) => p.id);

describe("orderPeople", () => {
  const people = crowd(40);
  const order = (viewer: string, time: number, list = people) => ids(orderPeople(list, dailySeed(viewer, time)));

  it("is steady within a UTC day, whatever order the database returned", () => {
    expect(order("a", now + 11 * 3_600_000)).toEqual(order("a", now));
    expect(order("a", now, [...people].reverse())).toEqual(order("a", now));
  });

  it("changes the next day and differs between viewers, losing nobody", () => {
    expect(order("a", now + DAY)).not.toEqual(order("a", now));
    expect(order("b", now)).not.toEqual(order("a", now));
    expect(order("a", now + DAY).sort()).toEqual(ids(people).sort());
  });

  it("puts better match groups first; a badge only helps inside its group", () => {
    const mixed = crowd(300, (i) => ({ matchPercentage: [0, 1, 29, 30, 100][i % 5], hasBadge: i % 2 === 0 }));
    const sorted = orderPeople(mixed, "seed");
    const groups = sorted.map((p) => (p.matchPercentage >= 30 ? 0 : p.matchPercentage > 0 ? 1 : 2));
    expect(groups).toEqual([...groups].sort());
    const plain = orderPeople(crowd(1000, (i) => ({ hasBadge: i % 2 === 0 })), "seed");
    const top = plain.slice(0, 500).filter((p) => p.hasBadge).length;
    expect(top).toBeGreaterThan(275);
    expect(top).toBeLessThan(400); // helped, not all of them on top
  });
});

describe("mixFirstPage", () => {
  const mix = (list: Orderable[]) => {
    const ordered = orderPeople(list, "seed");
    return { ordered, mixed: mixFirstPage(ordered, "seed") };
  };

  it("leaves up to 48 people as they are", () => {
    const { ordered, mixed } = mix(crowd(48));
    expect(mixed).toEqual(ordered);
  });

  it("holds 30 best, 10 newcomers and 8 others, five then three", () => {
    const { ordered, mixed } = mix(crowd(400, (i) => ({ matchPercentage: i < 100 ? 50 : 0, isNewcomer: i >= 350 })));
    const best = new Set(ids(ordered.slice(0, 30)));
    const page = mixed.slice(0, 48);
    expect(page.filter((p) => best.has(p.id))).toHaveLength(30);
    expect(page.filter((p) => p.isNewcomer).length).toBeGreaterThanOrEqual(10);
    expect(page.slice(0, 5).every((p) => best.has(p.id))).toBe(true);
    expect(page.slice(5, 8).some((p) => best.has(p.id))).toBe(false);
    expect(ids(mixed).sort()).toEqual(ids(ordered).sort());
  });

  it("gives unused newcomer places to the next best", () => {
    const { ordered, mixed } = mix(crowd(200, (i) => ({ matchPercentage: i < 60 ? 50 : 0 })));
    const nextBest = new Set(ids(ordered.slice(0, 48)));
    expect(mixed.slice(0, 48).filter((p) => nextBest.has(p.id)).length).toBeGreaterThanOrEqual(40);
    expect(new Set(ids(mixed)).size).toBe(200);
  });

  it("loses nobody just above one page", () => {
    for (const size of [49, 50, 60]) {
      const { ordered, mixed } = mix(crowd(size, (i) => ({ isNewcomer: i % 3 === 0 })));
      expect(ids(mixed).sort()).toEqual(ids(ordered).sort());
    }
  });
});

it("counts accounts 1 to 7 days old as newcomers", () => {
  const aged = (ms: number) => isNewcomer(now - ms, now);
  expect([DAY - 1, DAY, 7 * DAY, 7 * DAY + 1].map(aged)).toEqual([false, true, true, false]);
  expect(isNewcomer(null, now)).toBe(false);
});
