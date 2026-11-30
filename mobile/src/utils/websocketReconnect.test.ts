import {shouldReconnectOnForeground} from './websocketReconnect';

const base = {
  appState: 'active' as const,
  connectionStatus: 'reconnecting' as const,
  sessionInvalid: false,
};

describe('shouldReconnectOnForeground', () => {
  it('reconnects when the app becomes active while a backoff retry is pending', () => {
    expect(shouldReconnectOnForeground(base)).toBe(true);
  });

  it('reconnects from the failed (no-token) state too', () => {
    expect(shouldReconnectOnForeground({...base, connectionStatus: 'failed'})).toBe(true);
  });

  it('does not reconnect when the app is backgrounded or inactive', () => {
    expect(shouldReconnectOnForeground({...base, appState: 'background'})).toBe(false);
    expect(shouldReconnectOnForeground({...base, appState: 'inactive'})).toBe(false);
  });

  it('does not reconnect when already connected', () => {
    expect(shouldReconnectOnForeground({...base, connectionStatus: 'connected'})).toBe(false);
  });

  it('does not reconnect from the transient disconnected state (connect already in flight / session invalid)', () => {
    expect(shouldReconnectOnForeground({...base, connectionStatus: 'disconnected'})).toBe(false);
  });

  it('does not reconnect a known-dead session (logout owns that path)', () => {
    expect(shouldReconnectOnForeground({...base, sessionInvalid: true})).toBe(false);
  });
});
