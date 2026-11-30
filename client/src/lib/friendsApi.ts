import { apiRequest } from "./queryClient";

// ── Friend profile shape ─────────────────────────────────────────────────────
// Exact field shape returned by GET /api/friends and GET /api/friends/requests.
// Privacy by design: NO latitude/longitude, NO presence/lastActive, NO distance.
// city/country is coarse profile text only — never rendered as a map or distance.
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
  interests: string[];
  // Trivia badges (public, no location/presence). Render defensively.
  primaryBadge?: string | null;
  badgeCount?: number;
}

// Mutual-friendship status between the current user and another user, from the
// current user's point of view.
//   none        — no relationship
//   pending_out — current user sent a request, awaiting their answer
//   pending_in  — they requested the current user, awaiting our answer
//   friends     — mutual
export type FriendStatus = "none" | "pending_out" | "pending_in" | "friends";

async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await apiRequest(method, url, body);
  return (await res.json()) as T;
}

export const friendsApi = {
  list: () => json<{ friends: FriendUser[] }>("GET", "/api/friends"),
  requests: () => json<{ requests: FriendUser[] }>("GET", "/api/friends/requests"),
  status: (userId: string) =>
    json<{ status: FriendStatus }>("GET", `/api/friends/status/${userId}`),
  // Send a friend request to `addresseeId`.
  send: (addresseeId: string) =>
    json<{ status: FriendStatus }>("POST", "/api/friends/requests", { addresseeId }),
  // Accept/decline an incoming request — `userId` is the requester's id.
  accept: (userId: string) =>
    json<{ status: "friends" }>("POST", `/api/friends/requests/${userId}/accept`),
  decline: (userId: string) =>
    json<{ status: "declined" }>("POST", `/api/friends/requests/${userId}/decline`),
  // Remove a friend, or withdraw a still-pending outgoing request.
  remove: (userId: string) => json<{ ok: true }>("DELETE", `/api/friends/${userId}`),
};
