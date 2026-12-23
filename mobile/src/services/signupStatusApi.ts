import {getActiveServer} from './serverStore';

const TIMEOUT_MS = 8000;

/**
 * Is the active server full right now? GET /api/signup/status answers
 * `{full: boolean}` and nothing else. Plain fetch without credentials: the
 * endpoint is public and needs no cookie. Never rejects — anything but an
 * explicit yes (an older server without the endpoint, no network, a slow
 * reply) means "show no notice".
 */
export async function fetchSignupFull(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${getActiveServer()}/api/signup/status`, {
      headers: {Accept: 'application/json'},
      signal: controller.signal,
    });
    if (!res.ok) {
      return false;
    }
    const data: unknown = await res.json();
    return !!data && typeof data === 'object' && (data as {full?: unknown}).full === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
