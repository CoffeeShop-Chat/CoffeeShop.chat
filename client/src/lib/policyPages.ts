/**
 * Small pure helpers shared by the policy pages (Terms, Privacy, Child Safety
 * and the archive of their past versions). The documents themselves are the
 * Markdown files under client/public; nothing here changes their text.
 */

const DATE = /\d{1,2} [A-Z][a-z]+ \d{4}/;

/**
 * The date badge for a policy page, read from the document it shows:
 * "Effective · 31 December 2026" or "Last updated · 31 December 2026".
 * Undefined when the document names no date (or failed to load): the page then
 * shows no badge instead of a date somebody typed into the page.
 */
export function policyDateLabel(markdown: string): string | undefined {
  const effective = markdown.match(/^\*\*Effective Date:\*\*\s*([^\n]+)/m)?.[1];
  if (effective) return `Effective · ${effective.match(DATE)?.[0] ?? effective.trim()}`;

  const updated = markdown.match(/^\*\*Last updated:\*\*\s*([^\n]+)/m)?.[1];
  if (!updated) return undefined;
  const takesEffect = updated.match(new RegExp(`effective\\s+(${DATE.source})`, "i"))?.[1];
  if (takesEffect) return `Effective · ${takesEffect}`;
  const date = updated.match(DATE)?.[0];
  return date ? `Last updated · ${date}` : undefined;
}

const CURRENT_PAGES: Record<string, string> = {
  "/TOS.md": "/terms",
  "/PRIVACY.md": "/privacy",
  "/CHILD-SAFETY.md": "/child-safety",
};

/**
 * Where a link inside a policy should lead on the website: the documents link
 * to each other as files (`/PRIVACY.md`), which a browser shows as raw text or
 * downloads. Other links are returned unchanged.
 */
export function policyHref(href: string | undefined): string | undefined {
  if (!href) return href;
  if (CURRENT_PAGES[href]) return CURRENT_PAGES[href];
  if (href === "/legal/archive/") return "/legal/archive";
  const archived = href.match(/^\/legal\/archive\/([^/?#]+)\.md$/);
  return archived ? `/legal/archive/${archived[1]}` : href;
}

/**
 * The Terms and the Privacy Policy print the archive's address as plain text
 * ("Versions are archived at /legal/archive."). Make it a link when rendering.
 */
export function linkArchivePath(markdown: string): string {
  return markdown.replace(/(?<![\w([/.-])\/legal\/archive(?![\w/-]|\.\w)/g, "[/legal/archive](/legal/archive)");
}

/** The file behind `/legal/archive/<name>`, or null when the name is not a plain file name. */
export function archiveDocumentUrl(name: string): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(name) || name.includes("..")) return null;
  return `/legal/archive/${name}.md`;
}

/**
 * Whether a fetched policy file is really the file. The server answers an
 * address that does not exist with the app's own page (200, HTML), so a missing
 * document would otherwise be rendered as a page of markup.
 */
export function looksLikeMarkdown(ok: boolean, contentType: string | null, body: string): boolean {
  if (!ok || !body.trim()) return false;
  if (contentType && /text\/html/i.test(contentType)) return false;
  return !/^\s*<!doctype html/i.test(body);
}

/**
 * Pages anyone may read whatever the state of their account (signed out, under
 * review, banned): the policies, About, and the archive of past versions.
 */
export function isPolicyPage(path: string): boolean {
  return (
    ["/privacy", "/terms", "/child-safety", "/delete-account", "/about", "/legal/archive"].includes(path) ||
    path.startsWith("/legal/archive/")
  );
}
