import {getActiveServer} from './serverStore';

/**
 * Fetch the ACTIVE server's Terms of Service markdown — the SAME document its
 * web client renders (client/public/TOS.md, served statically at /TOS.md). Plain
 * fetch on purpose: it's a public static asset; no cookies/CSRF semantics.
 * Throws on any failure — the Terms screen owns the summary fallback.
 */
export async function fetchTos(): Promise<string> {
  const res = await fetch(`${getActiveServer()}/TOS.md`);
  if (!res.ok) {
    throw new Error(`Failed to fetch ToS: ${res.status}`);
  }
  const text = await res.text();
  if (!text.trim()) {
    throw new Error('Failed to fetch ToS: empty document');
  }
  return text;
}
