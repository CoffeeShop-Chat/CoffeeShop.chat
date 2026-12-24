import {useEffect} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import apiClient from '@services/apiClient';
import {useUser} from '@contexts/UserContext';
import {useWebSocket} from '@contexts/WebSocketContext';

export const UNREAD_COUNT_KEY = ['unread-count'];

/**
 * How many messages this person has not read, for the Chats tab's dot.
 *
 * Loaded once and again whenever a message arrives over the live connection;
 * reading a chat and returning to the app invalidate the same key
 * (`ChatScreen`, `useRefreshChatsOnReturn`). Zero when nobody is signed in or
 * the count cannot be loaded: a missing dot, never an error.
 */
export function useUnreadCount(): number {
  const {user} = useUser();
  const {onMessage} = useWebSocket();
  const queryClient = useQueryClient();

  const {data} = useQuery({
    queryKey: UNREAD_COUNT_KEY,
    queryFn: () => apiClient.get<{count: number}>('/api/messages/unread/count'),
    enabled: !!user,
    staleTime: 0,
  });

  useEffect(
    () =>
      onMessage(() => {
        queryClient.invalidateQueries({queryKey: UNREAD_COUNT_KEY});
      }),
    [onMessage, queryClient],
  );

  const count = user ? data?.count : 0;
  return typeof count === 'number' && count > 0 ? count : 0;
}

/** What the Chats tab's `tabBarBadge` gets: nothing at zero, so no dot. */
export function chatsTabBadge(unread: number): number | undefined {
  return unread > 0 ? unread : undefined;
}
