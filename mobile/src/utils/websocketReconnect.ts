import type {AppStateStatus} from 'react-native';

export type WsConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'reconnecting'
  | 'failed';

/**
 * Decide whether an AppState transition should trigger an immediate WebSocket
 * reconnect.
 *
 * The socket retries forever with capped exponential backoff, so a network
 * outage leaves it in `'reconnecting'` (a backoff timer pending), or in
 * `'failed'` if the very first connect couldn't even get a session token.
 * Foregrounding the app is a strong "connectivity may be back" signal, so we
 * cancel the pending backoff and reconnect *now* rather than waiting out a
 * delay that can be up to 60s.
 *
 * We reconnect only from those stuck states — never from `'connected'` (nothing
 * to do) and never from the transient `'disconnected'` state (an initial
 * connect is already in flight, or the session was just invalidated and the
 * `sessionInvalid` guard / logout owns it), so a foreground event can't stack a
 * second concurrent socket.
 */
export function shouldReconnectOnForeground(params: {
  appState: AppStateStatus;
  connectionStatus: WsConnectionStatus;
  sessionInvalid: boolean;
}): boolean {
  return (
    params.appState === 'active' &&
    (params.connectionStatus === 'reconnecting' ||
      params.connectionStatus === 'failed') &&
    !params.sessionInvalid
  );
}

/**
 * Is the app on screen? The server pushes a new message only when it believes
 * the app is not (server/pushPresence.ts), and a phone keeps its connection for
 * a while after the app leaves the screen, so the app reports each change.
 *
 * Only `'active'` is on screen: iOS's in-between `'inactive'` (app switcher,
 * notification shade) counts as off. A state that is not known yet counts as on
 * screen, which is also what the server assumes for a connection that has said
 * nothing.
 */
export function appIsOnScreen(
  appState: AppStateStatus | null | undefined,
): boolean {
  return appState !== 'background' && appState !== 'inactive';
}

