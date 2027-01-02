/**
 * The proxy in front of the app keeps its connections to the app for reuse.
 * Node closed an idle one after about five seconds, so a request the proxy
 * sent at that moment was lost: a 502 on a POST, "Message not sent" in the
 * app (production, 2026-12-31). The app must keep an idle connection longer
 * than the proxy would reuse it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import net, { type AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../../server/app";
import { DEFAULT_KEEP_ALIVE_MS, keepAliveMs } from "../../server/httpTimeouts";

const REQUEST = "GET /api/health HTTP/1.1\r\nHost: test\r\n\r\n";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let server: Server;
let port: number;

beforeAll(async () => {
  ({ server } = await createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("the app's connections to the proxy in front of it", () => {
  it("answers a second request on a connection that sat idle for longer than Node's own five seconds", async () => {
    const socket = net.connect(port, "127.0.0.1");
    let replies = 0;
    let closed = false;
    socket.on("data", (chunk) => { replies += (String(chunk).match(/HTTP\/1\.1 200/g) ?? []).length; });
    socket.on("close", () => { closed = true; });
    socket.on("error", () => { closed = true; });

    socket.write(REQUEST);
    await wait(1_000);
    expect(replies).toBe(1);

    await wait(7_500);
    expect(closed, "the app closed the idle connection").toBe(false);
    socket.write(REQUEST);
    await wait(1_000);
    expect(replies).toBe(2);
    socket.destroy();
  }, 20_000);

  it("keeps an idle connection longer than the two minutes a proxy reuses it for", () => {
    expect(DEFAULT_KEEP_ALIVE_MS).toBeGreaterThan(120_000);
    expect(server.keepAliveTimeout).toBe(DEFAULT_KEEP_ALIVE_MS);
  });

  it("reads HTTP_KEEP_ALIVE_SECONDS, and keeps the default for anything that is not 1 to 3600 whole seconds", () => {
    expect(keepAliveMs("300")).toBe(300_000);
    expect(keepAliveMs(" 60 ")).toBe(60_000);
    for (const bad of [undefined, "", "0", "-5", "2.5", "3601", "abc", "1e9"]) {
      expect(keepAliveMs(bad), String(bad)).toBe(DEFAULT_KEEP_ALIVE_MS);
    }
  });
});
