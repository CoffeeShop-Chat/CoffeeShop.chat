// Which live connections belong to an app that is not on screen.
//
// A new message is always handed to the recipient's open connection. Whether a
// push notification goes out as well used to depend on that connection alone:
// none open, push. But a phone keeps its connection for a while after the app
// leaves the screen, so a backgrounded app got neither a push nor anything it
// could show (found on real phones, 2026-12-23).
//
// The app now says when it leaves and returns: { type: 'appState', active }.
// A connection that has said nothing counts as on screen, which is how older
// apps and the web behave, so nothing changes for them.

const away = new WeakSet<object>();

/** Record what a connection's app said about being on screen. */
export function setAppActive(connection: object, active: boolean): void {
  if (active) away.delete(connection);
  else away.add(connection);
}

/**
 * Should a push go out for a message to the owner of this connection?
 * Yes when there is no open connection, or its app has left the screen.
 * `open` is WebSocket.OPEN.
 */
export function wantsPush(connection: { readyState: number } | undefined, open = 1): boolean {
  return !connection || connection.readyState !== open || away.has(connection);
}
