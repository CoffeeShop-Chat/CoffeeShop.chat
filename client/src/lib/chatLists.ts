import type { QueryClient } from '@tanstack/react-query';
import { coalesce } from './coalesce';

/** Longer than the wait before a chat is marked read, so one refresh covers both. */
export const CHAT_LISTS_DELAY_MS = 1000;

const refreshers = new WeakMap<QueryClient, ReturnType<typeof coalesce>>();

/**
 * Reload the conversation list and the unread count soon, once per burst.
 *
 * Every message and every "mark as read" wants both fresh. Loading them each
 * time cost 11 requests per TriviaBot answer (about 20 in the app) against a
 * limit of 400 per 15 minutes, so messages ask here instead of invalidating
 * these two keys.
 */
export function refreshChatLists(queryClient: QueryClient): void {
  let refresher = refreshers.get(queryClient);
  if (!refresher) {
    const again = () => refreshChatLists(queryClient);
    refresher = coalesce(() => {
      // Nobody sees them in a hidden tab, and the person may be using another
      // device on the same account: once, when somebody looks.
      if (document.hidden) {
        document.addEventListener('visibilitychange', again, { once: true });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/messages/unread/count'] });
    }, CHAT_LISTS_DELAY_MS);
    refreshers.set(queryClient, refresher);
  }
  refresher.schedule();
}
