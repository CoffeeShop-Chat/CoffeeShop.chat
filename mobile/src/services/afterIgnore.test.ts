import {QueryClient} from '@tanstack/react-query';
import {refreshAfterIgnore} from './afterIgnore';

const fs = require('fs');
const path = require('path');
const src = path.resolve(path.dirname(expect.getState().testPath as string), '..');

it('marks every list that shows or hides people by ignore as out of date, and nothing else', () => {
  const client = new QueryClient();
  const affected = [
    ['ignoredUsers', 'https://coffeeshop.chat', 'me'],
    ['activeUsers', {interests: []}],
    ['conversations'],
    ['unread-count'],
    ['posts', 'local'],
    ['post', 'p1'],
    ['friends'],
    ['friend-requests'],
    ['friend-status', 'u2'],
  ];
  const others = [['profile', 'me'], ['messages', 'u3'], ['userRating', 'u2']];
  for (const key of [...affected, ...others]) client.setQueryData(key, {});
  refreshAfterIgnore(client);
  const outdated = (key: unknown[]) => client.getQueryState(key)?.isInvalidated;
  expect(affected.filter(key => !outdated(key))).toEqual([]);
  expect(others.filter(outdated)).toEqual([]);
  client.clear();
});

// Each menu used to have its own list, and each list missed something: the
// unread dot everywhere, the friend state and the feed after a report.
describe('every place that ignores someone uses it', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) files.push(full);
    }
  };
  walk(src);
  const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
  const changes = /apiClient\.(?:post|delete)(?:<[^>]*>)?\(\s*(?:`\/api\/users\/\$\{\w+\}\/ignore`|'\/api\/users\/ignore'|'\/api\/users\/report')/g;
  const found = files
    .map(file => ({file: path.relative(src, file), text: fs.readFileSync(file, 'utf8') as string}))
    .filter(({text}) => count(text, changes) > 0);

  it('finds the places', () => {
    expect(found.map(({file}) => file).sort()).toEqual([
      'components/UserReportDialog.tsx',
      'screens/main/ActiveUsersScreen.tsx',
      'screens/main/ChatScreen.tsx',
      'screens/main/IgnoredUsersScreen.tsx',
    ]);
  });

  it('once for each of them', () => {
    for (const {file, text} of found) {
      expect([file, count(text, /refreshAfterIgnore\(queryClient\)/g)]).toEqual([file, count(text, changes)]);
    }
  });
});
