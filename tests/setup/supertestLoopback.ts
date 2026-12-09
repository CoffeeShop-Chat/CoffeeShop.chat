import dns from "node:dns";
import type { Server } from "node:http";
import { Server as TlsServer } from "node:tls";
import supertest from "supertest";

// supertest starts a throwaway server for every request with listen(0): every
// address, a port the system picks. It then calls 127.0.0.1:<port>. macOS will
// pick a port that another program already holds on 127.0.0.1 alone, and that
// program — not the app under test — answers the request. On a developer's Mac
// with an editor, a VPN client and a debugger running, that failed one random
// test in roughly every third full run (a 401 or 404 from nowhere).
//
// Listening on 127.0.0.1 itself closes that: the system never hands out a port
// that is already taken on the same address. Pinned by
// tests/unit/supertestLoopback.test.ts.

const LOOPBACK = "127.0.0.1";

/**
 * Start `server` on a free port of 127.0.0.1 and have the port known on return.
 * supertest reads the port straight after listen(), but listen(port, host) looks
 * the host up through dns.lookup, which answers on a later tick even for an IP
 * address. So the lookup is answered on the spot for this one call, in the shape
 * the caller asked for (older Node versions ask for one address, newer ones for a list).
 */
function listenOnLoopback(server: Server): void {
  const lookup = dns.lookup;
  (dns as { lookup: unknown }).lookup = (_host: string, ...rest: unknown[]) => {
    const done = rest[rest.length - 1] as (error: null, ...answer: unknown[]) => void;
    const options = rest.length > 1 ? (rest[0] as { all?: boolean } | null) : null;
    if (options && typeof options === "object" && options.all === true) {
      done(null, [{ address: LOOPBACK, family: 4 }]);
    } else {
      done(null, LOOPBACK, 4);
    }
  };
  try {
    server.listen(0, LOOPBACK);
  } finally {
    dns.lookup = lookup;
  }
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== LOOPBACK) {
    throw new Error(
      `tests/setup/supertestLoopback.ts: straight after listen() the server was on ${JSON.stringify(address)}, ` +
        `not on a port of ${LOOPBACK}. Node has changed how listen() resolves its host; this file needs updating.`,
    );
  }
}

type PatchedTest = { _server?: Server };
const Test = (supertest as unknown as { Test: { prototype: Record<string, unknown> } }).Test;

// Same as supertest's own serverAddress(), except for where the server listens.
Test.prototype.serverAddress = function (this: PatchedTest, app: Server, path: string): string {
  if (!app.address()) {
    listenOnLoopback(app);
    this._server = app;
  }
  const { port } = app.address() as { port: number };
  const protocol = app instanceof TlsServer ? "https" : "http";
  return `${protocol}://${LOOPBACK}:${port}${path}`;
};
