// The server says, live, that the other person has read my messages
// ({ type: 'messagesRead', readerId }). Pure helper for the open chat.

/**
 * My own unread messages in this list, marked read. Returns the same list when
 * nothing changes, and keeps untouched messages as the same objects.
 */
export function markOwnMessagesRead<T extends { senderId: string; isRead?: boolean | null }>(
  list: T[],
  myId: string,
): T[] {
  let changed = false;
  const next = list.map(message => {
    if (message.senderId !== myId || message.isRead === true) return message;
    changed = true;
    return { ...message, isRead: true };
  });
  return changed ? next : list;
}
