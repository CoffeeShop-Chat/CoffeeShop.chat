// @vitest-environment jsdom
/**
 * The web client's live connection must survive a server restart.
 *
 * Found on production 2026-12-16 during a deploy: the page retried 10 times in
 * ~14 s and then gave up for good ("Max reconnection attempts reached"), so
 * everyone with the site open lost live messages until they reloaded. The
 * cause: the connect effect depended on `reconnectAttempt` state, so each
 * failed attempt re-ran the effect and reconnected at once, skipping the
 * backoff; and a successful reconnect (resetting the counter) re-ran it again,
 * closing the healthy socket.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/contexts/UserContext", () => {
  // One stable object, as the real UserContext keeps between renders.
  const value = { user: { id: "u1", username: "tester" } };
  return { useUser: () => value };
});
vi.mock("@/lib/notificationSound", () => ({
  getNotificationSettings: () => ({ soundEnabled: false, pushEnabled: false }),
  playNotificationSound: () => {},
  showBrowserNotification: () => {},
}));
const invalidateQueries = vi.hoisted(() => vi.fn());
vi.mock("@/lib/queryClient", () => ({ queryClient: { invalidateQueries } }));

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  closedByClient = false;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send() {}
  close() {
    this.closedByClient = true;
    this.readyState = FakeWebSocket.CLOSED;
  }
  serverOpens() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
  serverDrops() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onerror?.({});
    this.onclose?.({ code: 1006, reason: "" });
  }
}

let root: Root;
let container: HTMLElement;

async function mountProvider() {
  const { WebSocketProvider } = await import("@/contexts/WebSocketContext");
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(WebSocketProvider, null, null));
  });
}

beforeEach(() => {
  invalidateQueries.mockClear();
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  FakeWebSocket.instances = [];
  (globalThis as any).WebSocket = FakeWebSocket;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const latest = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1];

describe("WebSocketProvider reconnection", () => {
  it("refreshes missed chat data once after reauthentication, never on transport open", async () => {
    await mountProvider();
    const auth = (userId: string) => latest().onmessage?.({
      data: JSON.stringify({ type: "authenticated", userId }),
    });
    await act(async () => { latest().serverOpens(); auth("u1"); });
    expect(invalidateQueries).not.toHaveBeenCalled();
    await act(async () => { latest().serverDrops(); });
    await act(async () => { vi.advanceTimersByTime(5000); });
    await act(async () => { latest().serverOpens(); auth("other"); });
    expect(invalidateQueries).not.toHaveBeenCalled();
    await act(async () => { auth("u1"); auth("u1"); });
    expect(invalidateQueries.mock.calls.map(([filter]) => filter.queryKey)).toEqual([
      ["/api/messages"], ["/api/conversations"], ["/api/messages/unread/count"],
    ]);
  });

  it("waits for the backoff delay instead of reconnecting at once", async () => {
    await mountProvider();
    await act(async () => latest().serverOpens());
    expect(FakeWebSocket.instances).toHaveLength(1);

    await act(async () => latest().serverDrops());
    // No new socket straight away: the first retry is 1–5 s later.
    expect(FakeWebSocket.instances).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("keeps trying through a long outage instead of giving up after 10 attempts", async () => {
    await mountProvider();
    for (let i = 0; i < 15; i++) {
      await act(async () => latest().serverDrops());
      await act(async () => { vi.advanceTimersByTime(61_000); });
    }
    expect(FakeWebSocket.instances.length).toBeGreaterThanOrEqual(16);
  });

  it("keeps a healthy reconnected socket open", async () => {
    await mountProvider();
    await act(async () => latest().serverDrops());
    await act(async () => { vi.advanceTimersByTime(5000); });
    const reconnected = latest();
    await act(async () => reconnected.serverOpens());
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(reconnected.closedByClient).toBe(false);
    expect(latest()).toBe(reconnected);
  });

  it("retries at once when the browser comes back online", async () => {
    await mountProvider();
    await act(async () => latest().serverDrops());
    const before = FakeWebSocket.instances.length;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(FakeWebSocket.instances.length).toBe(before + 1);
  });
});
