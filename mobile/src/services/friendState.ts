import type {QueryClient} from '@tanstack/react-query';

/** The friends and the requests. Safe to ask for often: two requests at most. */
export function refreshFriendLists(queryClient: QueryClient): void {
  queryClient.invalidateQueries({queryKey: ['friends']});
  queryClient.invalidateQueries({queryKey: ['friend-requests']});
}

/** Read again how things stand with one person, and both lists. */
export function refreshFriendState(queryClient: QueryClient, userId: string): void {
  queryClient.invalidateQueries({queryKey: ['friend-status', userId]});
  refreshFriendLists(queryClient);
}
