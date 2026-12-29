// "Export my data" in the app (Settings → Privacy). The file name and the
// words, pure so they are tested without native modules. The file is the same
// one the website gives (GET /api/users/me/export).

/** Same name as the website's download: coffeeshop-data-<username>-<date>.json */
export function exportFileName(username: string | null | undefined, now: Date = new Date()): string {
  const safe = (username ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'account';
  return `coffeeshop-data-${safe}-${now.toISOString().slice(0, 10)}.json`;
}

/**
 * Android hands text to the share sheet through a channel that fails above
 * about a megabyte. Text is only the fallback there (when the file cannot be
 * written to Downloads), and only below this many characters.
 */
export const MAX_SHARED_TEXT_CHARS = 200_000;

export const EXPORT_ROW_TITLE = 'Export my data';
export const EXPORT_ROW_SUBTITLE = 'Get a copy of your account as a file';
export const EXPORT_ROW_BUSY = 'Preparing your file…';

export type ExportOutcome =
  | {kind: 'saved'; fileName: string}
  | {kind: 'shared'; fileName: string}
  | {kind: 'dismissed'; fileName: string};

/** What to tell the person afterwards; null when the share sheet said it all. */
export function exportDoneAlert(outcome: ExportOutcome): {title: string; message: string} | null {
  if (outcome.kind === 'saved') {
    return {
      title: 'Saved to Downloads',
      message: `Your data is in your phone's Downloads folder as ${outcome.fileName}. It holds your messages, so keep it somewhere safe.`,
    };
  }
  return null;
}

export const EXPORT_FAILED_ALERT = {
  title: 'Couldn’t export your data',
  message: 'Nothing was saved. Check your connection and try again.',
};

export const EXPORT_TOO_LARGE_ALERT = {
  title: 'Couldn’t save the file',
  message:
    'This phone would not let the app save the file, and it is too large to share as text. Link an email in Settings, sign in on the website and use Export my data there.',
};
