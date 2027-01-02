// A person's open live connections: one for each device or browser tab.
//
// Until 2027-01-02 there was room for one per person. A second one closed the
// first, both clients answer a close by connecting again, and so the app and
// the website (or two tabs) kept throwing each other out every few seconds.
// Each new connection reloads the chat, which used up the account's 400
// requests per 15 minutes in under five minutes.
//
// Kept in this process's memory, like the rest of the live state.
import { WebSocket } from "ws";

/** A phone, two computers and a few tabs. A limit, because every connection
 *  costs memory, and its pings count towards the person's 30 frames a minute. */
export const MAX_CONNECTIONS_PER_PERSON = 6;
/** Told to the oldest one when there are too many. The website then waits until
 *  its tab is looked at again, instead of pushing out the next one. */
export const CLOSE_TOO_MANY = 4001;

interface Origin {
  /** The sign-in it was opened with. */
  session: string;
  /** Names the app or tab, when known. It has one connection at a time, so a
   *  new one takes the place of one whose loss was not noticed yet. */
  device?: string;
}

/** The app has one connection per sign-in, and sends its token with it. */
export const appDevice = (session: string) => `app:${session}`;

export class LiveConnections {
  private readonly byPerson = new Map<string, Map<WebSocket, Origin>>();

  /** Who is connected, for the counters that count people. */
  get people(): ReadonlyMap<string, unknown> {
    return this.byPerson;
  }

  add(userId: string, ws: WebSocket, origin: Origin): void {
    const mine = this.byPerson.get(userId) ?? new Map<WebSocket, Origin>();
    this.byPerson.set(userId, mine);
    if (origin.device) {
      for (const [earlier, { device }] of mine) {
        if (device === origin.device) this.drop(mine, earlier, 1000, "Replaced by a newer connection");
      }
    }
    mine.set(ws, { ...origin });
    if (mine.size > MAX_CONNECTIONS_PER_PERSON) {
      const [oldest] = mine.keys();
      this.drop(mine, oldest, CLOSE_TOO_MANY, "Too many connections");
    }
  }

  /** After a connection has closed. True when it was the person's last one. */
  remove(userId: string, ws: WebSocket): boolean {
    const mine = this.byPerson.get(userId);
    if (!mine?.delete(ws) || mine.size > 0) return false;
    this.byPerson.delete(userId);
    return true;
  }

  open(userId: string): WebSocket[] {
    return [...(this.byPerson.get(userId)?.keys() ?? [])].filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  /** To every device of this person. False when there was none to send to. */
  send(userId: string, payload: unknown, skip: { except?: WebSocket; exceptDevice?: string } = {}): boolean {
    const mine = this.byPerson.get(userId);
    const to = this.open(userId).filter((ws) => ws !== skip.except
      && (!skip.exceptDevice || mine?.get(ws)?.device !== skip.exceptDevice));
    if (to.length === 0) return false;
    const text = JSON.stringify(payload);
    for (const ws of to) ws.send(text);
    return true;
  }

  /** Ends this person's connections: all, or those of one sign-in, or all others. */
  close(userId: string, code: number, reason: string, which: { session?: string; exceptSession?: string } = {}): void {
    const mine = this.byPerson.get(userId);
    if (!mine) return;
    for (const [ws, { session }] of mine) {
      if (which.session !== undefined && session !== which.session) continue;
      if (which.exceptSession !== undefined && session === which.exceptSession) continue;
      this.drop(mine, ws, code, reason);
    }
    if (mine.size === 0) this.byPerson.delete(userId);
  }

  /** The same sign-in goes on under a new token. */
  renameSession(userId: string, from: string, to: string): void {
    for (const origin of this.byPerson.get(userId)?.values() ?? []) {
      if (origin.session !== from) continue;
      origin.session = to;
      if (origin.device === appDevice(from)) origin.device = appDevice(to);
    }
  }

  private drop(mine: Map<WebSocket, Origin>, ws: WebSocket, code: number, reason: string): void {
    mine.delete(ws);
    try { ws.close(code, reason); } catch { /* already closing */ }
  }
}
