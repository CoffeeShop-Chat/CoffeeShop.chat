import type { UserWithInterests } from '@shared/schema';

export type CurrentSessionResult =
  | { status: 'authenticated'; user: UserWithInterests }
  | { status: 'unauthenticated' }
  | { status: 'underReview' }
  | { status: 'banned' }
  | { status: 'unavailable' };

export const SESSION_CHECK_TIMEOUT_MS = 5_000;

export async function checkCurrentSession(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = SESSION_CHECK_TIMEOUT_MS,
): Promise<CurrentSessionResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl('/api/users/me', {
      credentials: 'include',
      signal: controller.signal,
    });

    if (response.ok) {
      return {
        status: 'authenticated',
        user: await response.json() as UserWithInterests,
      };
    }

    if (response.status === 403) {
      const code = (await response.json())?.code;
      if (code === "SAFETY_REVIEW") return { status: 'underReview' };
      if (code === "ACCOUNT_BANNED") return { status: 'banned' };
    }
    if (response.status === 401) {
      return { status: 'unauthenticated' };
    }

    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timeoutId);
  }
}
