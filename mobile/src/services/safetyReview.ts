// A response from the previous server must never lock the active server's UI.
type Listener = (server: string, message: string, banned?: boolean) => void;
const listeners = new Set<Listener>();

export function onSafetyReview(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifySafetyReview(server: string, message: string) {
  listeners.forEach(listener => listener(server, message));
}

export function notifyAccountBan(server: string) {
  listeners.forEach(listener => listener(server, 'Your account has been banned.', true));
}
