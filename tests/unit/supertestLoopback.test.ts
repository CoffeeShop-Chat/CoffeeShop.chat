import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import request from "supertest";
import express from "express";

// Why this exists: supertest starts a throwaway server for every request with
// listen(0) — every address, a port the system picks — and then calls
// 127.0.0.1:<port>. macOS will hand out a port that another program already
// holds on 127.0.0.1 alone (an editor helper, a VPN client, a debugger). The
// request then reaches that program, and a random test fails with its answer
// (a 401, a 404, an empty body). tests/setup/supertestLoopback.ts makes the
// throwaway server listen on 127.0.0.1 only, where the system never hands out
// a port that is already taken.

const app = express();
app.get("/ping", (_req, res) => res.json({ from: "the app under test" }));

const strangers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(strangers.splice(0).map((s) => new Promise((done) => s.close(done))));
});

/** Another "program": answers 418 on 127.0.0.1:<port> only. Resolves false if the port is taken. */
function strangerOn(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = http.createServer((_req, res) => { res.statusCode = 418; res.end("another program"); });
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => { strangers.push(s); resolve(true); });
  });
}

describe("supertest in this suite", () => {
  it("starts its throwaway server on 127.0.0.1 only", async () => {
    const test = request(app).get("/ping");
    const address = (test as unknown as { _server: http.Server })._server.address();
    expect(address).toMatchObject({ address: "127.0.0.1", family: "IPv4" });
    const res = await test;
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ from: "the app under test" });
  });

  // macOS hands out ports in sequence, so the ports just above the last one are
  // the next ones. Elsewhere (Linux picks at random) this passes either way.
  it("is not answered by another program that holds the next ports on 127.0.0.1", async () => {
    const probe = http.createServer().listen(0);
    const last = (probe.address() as { port: number }).port;
    await new Promise((done) => probe.close(done));
    for (let port = last + 1; port <= Math.min(last + 64, 65535); port++) await strangerOn(port);

    for (let i = 0; i < 8; i++) {
      const res = await request(app).get("/ping");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ from: "the app under test" });
    }
  });
});
