// Which live connections belong to an app that is not on screen.
//
// A new message is always handed to the recipient's open connection. Whether a
// push notification goes out as well used to depend on that connection alone:
// none open, push. But a phone keeps its connection for a while after the app
// leaves the screen, so a backgrounded app got neither a push nor anything it
// could show (found on real phones, 2026-12-23).
//
// The app says when it leaves and returns: { type: 'appState', active }, and the
// website when its tab is hidden or shown (since 2027-01-02: before, a tab left
// open on a computer kept the phone silent for as long as it was open). A
// connection that has said nothing counts as on screen, as in older apps.

const away = new WeakSet<object>();

/** Record what a connection's app said about being on screen. */
export function setAppActive(connection: object, active: boolean): void {
  if (active) away.delete(connection);
  else away.add(connection);
}

/**
 * Should a push go out for a message to the person with these connections?
 * Yes unless one of them is open and on screen: then they see it arrive there.
 * `open` is WebSocket.OPEN.
 */
export function wantsPush(connections: Iterable<{ readyState: number }>, open = 1): boolean {
  for (const connection of connections) {
    if (connection.readyState === open && !away.has(connection)) return false;
  }
  return true;
}
