/** What is looked at of a message; the two Message types in the app both have it. */
type Row = {id: string; senderId: string; content: string};

/** The chat's own row for a message whose send has not been confirmed yet. */
const isTemp = (message: Row) =>
  typeof message.id === 'string' && message.id.startsWith('temp-');

/**
 * A chat loaded again while a message is still being sent: the server's list,
 * plus the rows still being sent that it does not hold. Without this the row
 * disappeared until its send was confirmed.
 *
 * The server may have the message although the confirmation has not arrived.
 * Then it is a row of the same sender and text that the chat did not have
 * before, and it takes the place of the temporary one (one for one, as the same
 * text can be sent twice).
 */
export function withStillSending<T extends Row>(fresh: T[], shown: T[] | undefined): T[] {
  const sending = (shown ?? []).filter(isTemp);
  if (sending.length === 0) return fresh;
  const before = new Set((shown ?? []).map(message => message.id));
  const arrived = fresh.filter(message => !before.has(message.id));
  const missing = sending.filter(temp => {
    const at = arrived.findIndex(
      message => message.senderId === temp.senderId && message.content === temp.content,
    );
    if (at < 0) return true;
    arrived.splice(at, 1);
    return false;
  });
  return missing.length === 0 ? fresh : [...fresh, ...missing];
}
