// Ignored people (Profile → Privacy → Ignored people). The shared query and
// the wording, kept apart from the page so they are unit-tested
// (tests/unit/ignoredPeople.test.ts).
import type { QueryClient } from "@tanstack/react-query";

export interface IgnoredPerson {
  id: string;
  username: string;
  avatarUrl: string | null;
}

export interface IgnoredResponse {
  ignoredUserIds: string[];
  /** Missing on servers older than the list of names. */
  ignoredUsers?: IgnoredPerson[];
}

/** One cache entry for every reader of `GET /api/users/ignored`. */
export const IGNORED_QUERY_KEY = ["/api/users/ignored"] as const;

/** Queries that show or hide people by ignore. */
const QUERIES_AFFECTED_BY_IGNORE = [
  "/api/users/ignored",
  "/api/users/active",
  "/api/conversations",
  "/api/messages/unread/count",
  "/api/posts",
  "comments",
  "friends",
  "friend-requests",
  "friend-status",
] as const;

/**
 * Call this after every ignore and every lifted one, from whatever menu. The
 * menus used to have a list each, and most left "Nobody ignored" on the page
 * until a reload.
 */
export function refreshAfterIgnore(queryClient: QueryClient): void {
  for (const key of QUERIES_AFFECTED_BY_IGNORE) void queryClient.invalidateQueries({ queryKey: [key] });
}

/** Said after ignoring someone in a chat: the chat is gone from the list, so say where the way back is. */
export const ignoredNotice = (username: string) =>
  `${username} can no longer message you. To undo this, open Profile → Ignored people.`;

/** "1 person", "3 people". */
export function peopleCount(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

/** The people to list, by name. An older server sends ids only. */
export function ignoredPeopleFrom(data: IgnoredResponse | undefined): IgnoredPerson[] {
  if (!data) return [];
  if (data.ignoredUsers) return data.ignoredUsers;
  return (data.ignoredUserIds ?? []).map((id) => ({ id, username: `Ignored person · ${id.slice(0, 8)}`, avatarUrl: null }));
}

/** The cached reply with one person taken out, so their row leaves at once. */
export function withoutPerson(data: IgnoredResponse | undefined, id: string): IgnoredResponse | undefined {
  if (!data) return data;
  return {
    ...data,
    ignoredUserIds: (data.ignoredUserIds ?? []).filter((other) => other !== id),
    ...(data.ignoredUsers ? { ignoredUsers: data.ignoredUsers.filter((person) => person.id !== id) } : {}),
  };
}
