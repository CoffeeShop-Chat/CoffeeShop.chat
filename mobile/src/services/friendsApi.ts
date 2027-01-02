import {apiClient} from './apiClient';

/**
 * A friend / friend-request profile, keyed by the OTHER user's id.
 *
 * ANTI-STALKING RULE: this shape intentionally carries NO presence
 * (online / last-seen) and NO location/distance — only coarse
 * `city, country` text. Do not add such fields to any Friends surface.
 */
export interface FriendUser {
  id: string;
  username: string;
  avatarUrl: string | null;
  ageRange: string | null;
  gender: string | null;
  bio: string | null;
  city: string | null;
  country: string | null;
  averageRating: number;
  ratingCount: number;
  isPro: boolean;
  // Optional: only present once the friend payload carries public interests
  // (added alongside the web Friends UI). Render defensively (`interests ?? []`).
  interests?: string[];
  // Trivia badges (public, no location/presence). Render defensively.
  primaryBadge?: string | null;
  badgeCount?: number;
}

export type FriendStatus = 'none' | 'pending_out' | 'pending_in' | 'friends';

export interface FriendState {
  status: FriendStatus;
  /** With status `none`: false when only the other person may ask (they
   *  declined, or removed this person, last). Absent on an older server. */
  canRequest?: boolean;
}

export const friendsApi = {
  /** Accepted (mutual) friends. */
  list: () => apiClient.get<{friends: FriendUser[]}>('/api/friends'),

  /** Incoming friend requests — each item is the requester's profile. */
  requests: () =>
    apiClient.get<{requests: FriendUser[]}>('/api/friends/requests'),

  /** Friendship status relative to `userId` (the other user). */
  status: (userId: string) =>
    apiClient.get<FriendState>(`/api/friends/status/${userId}`),

  /** Send a friend request to `addresseeId`. */
  send: (addresseeId: string) =>
    apiClient.post<{status: 'pending' | 'friends'}>('/api/friends/requests', {
      addresseeId,
    }),

  /** Accept the incoming request from `userId` (the requester's id). */
  accept: (userId: string) =>
    apiClient.post<{status: 'friends'}>(
      `/api/friends/requests/${userId}/accept`,
    ),

  /** Decline the incoming request from `userId` (the requester's id). */
  decline: (userId: string) =>
    apiClient.post<{status: 'declined'}>(
      `/api/friends/requests/${userId}/decline`,
    ),

  /** Remove a friend, or cancel an outgoing request, by the other user's id. */
  remove: (userId: string) =>
    apiClient.delete<{ok: true}>(`/api/friends/${userId}`),
};

/** How things stand with one person; every reader shares this cache entry. */
export const friendStatusQuery = (userId: string) => ({
  queryKey: ['friend-status', userId],
  queryFn: () => friendsApi.status(userId),
});

export default friendsApi;
