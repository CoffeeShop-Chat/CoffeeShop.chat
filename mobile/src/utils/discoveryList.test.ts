import {discoveryRows, nextPage} from './discoveryList';

const user = (id: string, section?: 'nearby' | 'around', username = id) => ({id, username, section, interests: []}) as any;
const bots = [user('t', 'nearby', 'TriviaBot'), user('s', 'nearby', 'SupportBot')];
const keys = (...pages: any[][]) => discoveryRows(pages.map(users => ({users}))).map(row => row.key);

describe('discoveryRows', () => {
  it('puts the heading between people nearby and people around', () => {
    expect(keys([...bots, user('a', 'nearby'), user('b', 'around')])).toEqual(['t', 's', 'a', 'around-heading', 'b']);
  });
  it('says so when nobody is near', () => {
    expect(keys([...bots, user('b', 'around')])).toEqual(['t', 's', 'nobody-near', 'around-heading', 'b']);
  });
  it('is empty when only the bots are there', () => {
    expect(keys(bots)).toEqual(['t', 's', 'empty']);
    expect(keys([])).toEqual(['empty']);
  });
  it('keeps a person who moved between two pages once', () => {
    expect(keys([...bots, user('a'), user('b')], [user('b'), user('c')])).toEqual(['t', 's', 'a', 'b', 'c']);
  });
});

it('asks for another page only when the server says there is one', () => {
  expect(nextPage({users: [], pagination: {page: 1, hasNext: true}})).toBe(2);
  expect(nextPage({users: [], pagination: {page: 2, hasNext: false}})).toBeUndefined();
  expect(nextPage({users: []})).toBeUndefined();
});
