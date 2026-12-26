import { describe, expect, it } from 'vitest';
import { arrangePeople, distanceLabel, peopleLabel, type PeoplePage } from '../../client/src/lib/discoveryList';

const user = (id: string, section: 'nearby' | 'around' = 'nearby', username = id) => ({ id, username, section }) as any;
const page = (n: number, total: number, users: any[]): PeoplePage => ({ users, pagination: { page: n, total, hasNext: false } });
const bots = [user('t', 'nearby', 'TriviaBot'), user('s', 'nearby', 'SupportBot')];

describe('arrangePeople', () => {
  it('splits nearby from around and counts people, not bots', () => {
    const list = arrangePeople([page(1, 5, [...bots, user('a'), user('b', 'around'), user('c', 'around')])]);
    expect(list.nearby.map((u) => u.id)).toEqual(['t', 's', 'a']);
    expect(list.around.map((u) => u.id)).toEqual(['b', 'c']);
    expect(list.nearbyCount).toBe(1);
  });
  it('keeps a person who moved between two pages once', () => {
    const list = arrangePeople([page(1, 122, [...bots, user('a'), user('b')]), page(2, 122, [user('b'), user('c')])]);
    expect(list.nearby.map((u) => u.id)).toEqual(['t', 's', 'a', 'b', 'c']);
    expect(list.nearbyCount).toBe(120);
  });
  it('copes with nothing loaded', () => expect(arrangePeople([])).toEqual({ nearby: [], around: [], nearbyCount: 0 }));
});

it('words the ranges and stays silent without one', () => {
  expect((['under10', 'under50', 'under100', 'over100', null, undefined] as const).map(distanceLabel))
    .toEqual(['under 10 km', '10–50 km', '50–100 km', 'over 100 km', null, null]);
  expect([0, 1, 2].map(peopleLabel)).toEqual(['0 people', '1 person', '2 people']);
});
