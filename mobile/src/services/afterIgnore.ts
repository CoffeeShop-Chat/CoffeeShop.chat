import type {QueryClient} from '@tanstack/react-query';
import {CONVERSATIONS_KEY, UNREAD_COUNT_KEY} from '@services/chatLists';

/** Queries that show or hide people by ignore. */
const QUERIES_AFFECTED_BY_IGNORE = [
  ['ignoredUsers'],
  ['activeUsers'],
  CONVERSATIONS_KEY,
  UNREAD_COUNT_KEY,
  ['posts'],
  ['post'], // an open post, for its comments
  ['friends'],
  ['friend-requests'],
  ['friend-status'],
];

/**
 * Call this after every ignore, every block that came with a report and every
 * lifted ignore, from whatever menu. The menus used to have a list each, and
 * all of them left the unread dot of the ignored chat standing.
 */
export function refreshAfterIgnore(queryClient: QueryClient): void {
  for (const queryKey of QUERIES_AFFECTED_BY_IGNORE) {
    queryClient.invalidateQueries({queryKey});
  }
}
