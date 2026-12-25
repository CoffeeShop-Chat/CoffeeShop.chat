// How the Discover list is arranged and worded. Pure: no native imports.
// Design: docs/design/2026-12-25-discovery-variety-claude-design-prompt.md
import type {UserWithInterests} from '@shared/schema';
import {isBot} from '@utils/botUtils';

export interface PeoplePage {
  users: UserWithInterests[];
  /** Missing on a server older than paging. */
  pagination?: {page: number; hasNext: boolean};
}

export type DiscoveryRow =
  | {kind: 'person'; key: string; user: UserWithInterests}
  | {kind: 'nobodyNear' | 'aroundHeading' | 'empty'; key: string};

export function nextPage(last: PeoplePage): number | undefined {
  return last.pagination?.hasNext ? last.pagination.page + 1 : undefined;
}

/**
 * One flat list: people nearby (the two bots first), then "Also around".
 * Someone can move between pages while they load, so each person is kept once.
 * A server older than `section` sends none, and everybody counts as nearby.
 */
export function discoveryRows(pages: readonly PeoplePage[]): DiscoveryRow[] {
  const seen = new Set<string>();
  const users = pages
    .flatMap(page => page.users)
    .filter(user => !seen.has(user.id) && !!seen.add(user.id));
  const person = (user: UserWithInterests): DiscoveryRow => ({kind: 'person', key: user.id, user});
  const nearby = users.filter(user => user.section !== 'around');
  const around = users.filter(user => user.section === 'around');
  const nobodyNear = nearby.every(user => isBot(user.username));

  const rows = nearby.map(person);
  if (around.length > 0) {
    if (nobodyNear) rows.push({kind: 'nobodyNear', key: 'nobody-near'});
    rows.push({kind: 'aroundHeading', key: 'around-heading'}, ...around.map(person));
  } else if (nobodyNear) {
    rows.push({kind: 'empty', key: 'empty'});
  }
  return rows;
}
