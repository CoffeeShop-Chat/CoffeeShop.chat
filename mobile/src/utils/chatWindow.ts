/**
 * Which messages a chat lays out. Pure: no native imports.
 *
 * A chat shows its newest `CHAT_PAGE` messages and offers the earlier ones on
 * request, instead of laying out everything it has (the newest 500, plus every
 * message of the sitting). Two reasons:
 *
 * - A list that keeps only some rows mounted has to estimate the height of the
 *   others, and a row at the edge of the mounted ones changes the total as it
 *   comes and goes. The list then cannot rest at its end: it either moves by
 *   itself for as long as the chat is open, or stops short of the newest
 *   message (Pixel, 2027-01-01). With few rows, all of them stay mounted and
 *   nothing is estimated.
 * - Opening a 500-message chat took about five seconds to reach its end.
 */
export const CHAT_PAGE = 50;

/**
 * The server returns the newest 500 messages of a conversation and nothing
 * before them (`CONVERSATION_HISTORY_LIMIT` in server/storage.ts). A chat that
 * arrives with this many may have more that the app cannot ask for, so it is
 * never marked as shown from its beginning. `tests/unit/chatHistoryLimitMirror.test.ts`
 * fails when the two numbers differ.
 */
export const SERVER_HISTORY_LIMIT = 500;

/** The rows to lay out: the newest `shown`, oldest first. */
export function shownMessages<T>(all: readonly T[], shown: number): T[] {
  return shown >= all.length ? all.slice() : all.slice(all.length - shown);
}

/** How many to show after "Show earlier messages". */
export function showEarlier(total: number, shown: number, page: number = CHAT_PAGE): number {
  return Math.min(total, shown + page);
}

/**
 * What stands above the oldest message shown.
 *
 * `'more'`: earlier messages can be shown. `'beginning'`: the whole of a chat
 * longer than one page is shown. `'none'`: a chat that fits in one page, or one
 * where the server returned as many as it ever does (`serverLimit`), so there
 * may be more that it cannot give: that is not the beginning.
 */
export function earlierState(input: {
  total: number;
  shown: number;
  serverLimit: number;
  page?: number;
}): 'more' | 'beginning' | 'none' {
  const {total, shown, serverLimit, page = CHAT_PAGE} = input;
  if (shown < total) return 'more';
  return total > page && total < serverLimit ? 'beginning' : 'none';
}

/**
 * What came in since the list was last looked at, however it came: live, with
 * a send, or with a reload of the chat (after a reconnect, or when a bot's
 * reply was fetched because the live connection was down).
 *
 * `lastNewestId` and `prevTotal` describe the list as it was. New is what
 * stands after the row that was the newest then. Two things that measure
 * cannot see are covered by how much the list grew: a row placed before that
 * one, and that one being gone, which is a message still being sent taking its
 * server id in the same place, or a removed message. A list that was empty is
 * a chat being opened: nothing in it is "new".
 *
 * The count is not simply the growth: a chat that holds as many messages as
 * the server returns stays the same length when a reload brings a new one.
 */
export function addedSince<T extends {id: string}>(
  all: readonly T[],
  lastNewestId: string | null,
  prevTotal: number,
): {count: number; rows: T[]} {
  if (lastNewestId === null) return {count: 0, rows: []};
  const grown = Math.max(0, all.length - prevTotal);
  let at = -1;
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].id === lastNewestId) {
      at = i;
      break;
    }
  }
  if (at < 0) return {count: grown, rows: grown ? all.slice(all.length - grown) : []};
  const rows = all.slice(at + 1);
  return {count: Math.max(rows.length, grown), rows};
}

/**
 * How many to show after the chat's messages changed.
 *
 * At the newest message the window slides: one page, and the oldest rows leave
 * as new ones arrive. For someone reading further up nothing above them may
 * move, so the window only grows, by what was added below.
 */
export function afterMessagesChanged(input: {
  shown: number;
  total: number;
  added: number;
  atEnd: boolean;
  page?: number;
}): number {
  const {shown, total, added, atEnd, page = CHAT_PAGE} = input;
  if (total <= page || atEnd) return page;
  return Math.max(page, Math.min(total, shown + Math.max(0, added)));
}

/** What a screen reader says for the "new messages below" marker. */
export function newBelowHint(count: number): string {
  return `${count} new ${count === 1 ? 'message' : 'messages'}. Go to the newest`;
}
