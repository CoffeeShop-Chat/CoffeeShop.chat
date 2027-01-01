type Row = { id: string; senderId: string; content: string };

/**
 * The messages sent in this chat, without the temporary rows that the freshly
 * loaded history already holds. That happens when the connection was lost
 * before the confirmation came: the message stood there twice.
 *
 * A temporary row has arrived when the history has a row of the same sender and
 * text that was not in it before (`seen`), one for one, as the same text can be
 * sent twice. The app has the same rule (mobile/src/utils/stillSending.ts).
 */
export function withoutArrived<T extends Row>(sent: T[], history: readonly Row[], seen: ReadonlySet<string>): T[] {
  if (!sent.some((m) => m.id.startsWith("temp-"))) return sent;
  const confirmed = new Set(sent.map((m) => m.id));
  const arrived = history.filter((m) => !seen.has(m.id) && !confirmed.has(m.id));
  const left = sent.filter((m) => {
    if (!m.id.startsWith("temp-")) return true;
    const at = arrived.findIndex((a) => a.senderId === m.senderId && a.content === m.content);
    if (at < 0) return true;
    arrived.splice(at, 1);
    return false;
  });
  return left.length === sent.length ? sent : left;
}
