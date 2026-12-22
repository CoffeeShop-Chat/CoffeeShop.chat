import { EventEmitter } from "node:events";
import { WebSocket } from "ws";
import { afterEach, expect, it, vi } from "vitest";
import { startBrowserHeartbeat, watchSocket } from "../../server/socketLiveness";

function fixture() {
  vi.useFakeTimers();
  const release = vi.fn();
  const ws = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN,
    ping: vi.fn(),
    terminate: vi.fn(() => { ws.emit("close"); }),
  });
  watchSocket(ws as unknown as WebSocket, release);
  return { ws, release };
}

afterEach(() => { vi.useRealTimers(); });

it("terminates a silent peer only after two unanswered probes", () => {
  const { ws, release } = fixture();
  vi.advanceTimersByTime(89_999);
  expect(ws.ping).toHaveBeenCalledTimes(2);
  expect(ws.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(ws.terminate).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("lets a delayed pong recover and cancels probes on normal close", () => {
  const { ws, release } = fixture();
  for (let i = 0; i < 5; i++) {
    vi.advanceTimersByTime(60_000);
    ws.emit("pong");
  }
  ws.emit("close");
  vi.advanceTimersByTime(120_000);
  expect(ws.ping).toHaveBeenCalledTimes(10);
  expect(ws.terminate).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("handles errors before authentication and releases only once", () => {
  const { ws, release } = fixture();
  ws.emit("error", new Error("peer disconnected"));
  ws.emit("close");
  expect(release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("sends browser heartbeats only while writable and clears the timer on close", () => {
  vi.useFakeTimers();
  const ws = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN, bufferedAmount: 10, send: vi.fn(),
  });
  startBrowserHeartbeat(ws as unknown as WebSocket);
  vi.advanceTimersByTime(2500);
  expect(ws.send).not.toHaveBeenCalled();
  ws.bufferedAmount = 0;
  vi.advanceTimersByTime(2500);
  expect(ws.send).toHaveBeenCalledWith('{"type":"heartbeat"}');
  ws.emit("close");
  expect(vi.getTimerCount()).toBe(0);
});
