import type { QueryClient } from '@tanstack/react-query';
import { coalesce } from './coalesce';

/** Longer than the wait before a chat is marked read, so one refresh covers both. */
export const CHAT_LISTS_DELAY_MS = 1000;

interface Refresher { schedule: () => void; count: boolean }
const refreshers = new WeakMap<QueryClient, Refresher>();
const COUNT_KEY = ['/api/messages/unread/count'];

/** The chat on screen, if any. */
let openChat: string | null = null;
export function setOpenChat(userId: string | null): void {
  openChat = userId;
}

/**
 * Reload the conversation list and, unless `count` is false, the unread count
 * soon, once per burst.
 *
 * Every message and every "mark as read" wants both fresh. Loading them each
 * time cost 11 requests per TriviaBot answer (about 20 in the app) against a
 * limit of 400 per 15 minutes, so messages ask here instead of invalidating
 * these two keys.
 */
export function refreshChatLists(queryClient: QueryClient, { count = true } = {}): void {
  let refresher = refreshers.get(queryClient);
  if (!refresher) {
    const again = () => refresher!.schedule();
    const { schedule } = coalesce(() => {
      // Nobody sees them in a hidden tab, and the person may be using another
      // device on the same account: once, when somebody looks.
      if (document.hidden) {
        document.addEventListener('visibilitychange', again, { once: true });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
      if (refresher!.count) void queryClient.invalidateQueries({ queryKey: COUNT_KEY });
      refresher!.count = false;
    }, CHAT_LISTS_DELAY_MS);
    refresher = { schedule, count: false };
    refreshers.set(queryClient, refresher);
  }
  refresher.count ||= count;
  refresher.schedule();
}

/** Is this chat on screen, in a tab somebody can see? */
export const isInFront = (userId: string): boolean => userId === openChat && !document.hidden;

/** For a message that has just arrived. One's own, from another device, and one
 *  in the chat in front of the person leave the unread count as it is. */
export function refreshForMessage(queryClient: QueryClient, message: { senderId: string }, myId: string | undefined): void {
  refreshChatLists(queryClient, { count: !isInFront(message.senderId) && message.senderId !== myId });
}

/**
 * For a chat that has been marked read. With `arrivedAt`, when its first unread
 * message came: the count can include that only if it was loaded since. Without
 * (read on another device): unless it is zero already.
 */
export function refreshAfterRead(queryClient: QueryClient, arrivedAt?: number): void {
  const shown = queryClient.getQueryState<{ count?: number }>(COUNT_KEY);
  refreshChatLists(queryClient, {
    count: arrivedAt === undefined ? shown?.data?.count !== 0 : (shown?.dataUpdatedAt ?? 0) >= arrivedAt,
  });
}
