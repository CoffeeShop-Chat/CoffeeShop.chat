// Where this server says its source code is published. The code is AGPL, so
// people using a server are to be offered its source; a modified server points
// at its own. Pure helpers plus one fetch; unit-tested in
// tests/unit/sourceLinkWeb.test.ts.

export type SourceLink = { url: string; host: string };

// A plain https address with no sign-in part. Anything else counts as no link:
// it is shown to visitors and opened in their browser.
const HTTPS_ADDRESS = /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(:\d{1,5})?(\/[^\s]*)?$/i;

/** The link in a `/api/server-info` answer, or null. */
export function sourceLinkFrom(info: unknown): SourceLink | null {
  const source = (info as { links?: { source?: unknown } } | null | undefined)?.links?.source;
  if (typeof source !== "string" || source.length > 200) return null;
  const match = HTTPS_ADDRESS.exec(source);
  return match ? { url: source, host: match[1].toLowerCase() } : null;
}

/** Never rejects: any failure means "show no link". */
export async function fetchSourceLink(): Promise<SourceLink | null> {
  try {
    const res = await fetch("/api/server-info");
    if (!res.ok) return null;
    return sourceLinkFrom(await res.json());
  } catch {
    return null;
  }
}
