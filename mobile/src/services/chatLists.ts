import type {QueryClient} from '@tanstack/react-query';
import {coalesce} from '@utils/coalesce';

export const CONVERSATIONS_KEY = ['conversations'];
export const UNREAD_COUNT_KEY = ['unread-count'];

/** Longer than the wait before a chat is marked read, so one refresh covers both. */
export const CHAT_LISTS_DELAY_MS = 1000;

const refreshers = new WeakMap<QueryClient, ReturnType<typeof coalesce>>();

/**
 * Reload the conversation list and the unread count soon, once per burst.
 *
 * Every new message and every "mark as read" wants both lists fresh. Loading
 * them each time cost about 20 requests per TriviaBot answer and used up the
 * account's request limit (2026-12-30), so everyone asks here instead of
 * invalidating these two keys on a message.
 */
export function refreshChatLists(queryClient: QueryClient): void {
  let refresher = refreshers.get(queryClient);
  if (!refresher) {
    refresher = coalesce(() => {
      queryClient.invalidateQueries({queryKey: CONVERSATIONS_KEY});
      queryClient.invalidateQueries({queryKey: UNREAD_COUNT_KEY});
    }, CHAT_LISTS_DELAY_MS);
    refreshers.set(queryClient, refresher);
  }
  refresher.schedule();
}
