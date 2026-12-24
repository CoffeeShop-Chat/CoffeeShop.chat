// @vitest-environment jsdom
/**
 * The web client's side of the live read notice: the server says
 * { type: 'messagesRead', readerId } and the open chat shows "read" at once.
 * Before this the sender saw it only after leaving the chat and coming back.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { markOwnMessagesRead } from "../../client/src/lib/readReceipts";

vi.mock("@/contexts/UserContext", () => {
  const value = { user: { id: "u1", username: "tester" } };
  return { useUser: () => value };
});
vi.mock("@/lib/notificationSound", () => ({
  getNotificationSettings: () => ({ soundEnabled: false, pushEnabled: false }),
  playNotificationSound: () => {},
  showBrowserNotification: () => {},
}));
vi.mock("@/lib/queryClient", () => ({ queryClient: { invalidateQueries: vi.fn() } }));

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send() {}
  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }
}

let root: Root;
let ws: ReturnType<typeof import("@/contexts/WebSocketContext")["useWebSocket"]>;

async function mountProvider() {
  const { WebSocketProvider, useWebSocket } = await import("@/contexts/WebSocketContext");
  const Capture = () => {
    ws = useWebSocket();
    return null;
  };
  root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(React.createElement(WebSocketProvider, null, React.createElement(Capture)));
  });
  const socket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  await act(async () => {
    socket.readyState = FakeWebSocket.OPEN;
    socket.onopen?.();
    socket.onmessage?.({ data: JSON.stringify({ type: "authenticated", userId: "u1" }) });
  });
  return async (frame: unknown) => {
    await act(async () => {
      socket.onmessage?.({ data: JSON.stringify(frame) });
    });
  };
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  (globalThis as any).WebSocket = FakeWebSocket;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.restoreAllMocks();
});

describe("WebSocketProvider passes on a live read notice", () => {
  it("hands the reader to a listener, and stops after it unsubscribes", async () => {
    const receive = await mountProvider();
    const seen: string[] = [];
    let unsubscribe = () => {};
    await act(async () => {
      unsubscribe = ws.onMessagesRead(readerId => seen.push(readerId));
    });

    await receive({ type: "messagesRead", readerId: "u2" });
    expect(seen).toEqual(["u2"]);

    await act(async () => unsubscribe());
    await receive({ type: "messagesRead", readerId: "u3" });
    expect(seen).toEqual(["u2"]);
  });

  it("ignores a notice that does not name a reader", async () => {
    const receive = await mountProvider();
    const seen: unknown[] = [];
    await act(async () => {
      ws.onMessagesRead(readerId => seen.push(readerId));
    });

    await receive({ type: "messagesRead" });
    await receive({ type: "messagesRead", readerId: 42 });
    await receive({ type: "messagesRead", readerId: "" });
    expect(seen).toEqual([]);
  });
});

describe("markOwnMessagesRead", () => {
  const list = [
    { id: "a", senderId: "me", isRead: true },
    { id: "b", senderId: "them", isRead: false },
    { id: "c", senderId: "me", isRead: false },
    { id: "d", senderId: "me", isRead: null },
  ];

  it("marks only my own unread messages", () => {
    expect(markOwnMessagesRead(list, "me").map(m => `${m.id}:${m.isRead}`))
      .toEqual(["a:true", "b:false", "c:true", "d:true"]);
  });

  it("returns the same list when nothing changes, so nothing re-renders", () => {
    const allRead = [{ id: "a", senderId: "me", isRead: true }, { id: "b", senderId: "them", isRead: false }];
    expect(markOwnMessagesRead(allRead, "me")).toBe(allRead);
  });

  it("leaves the untouched messages as the same objects", () => {
    const next = markOwnMessagesRead(list, "me");
    expect(next[0]).toBe(list[0]);
    expect(next[1]).toBe(list[1]);
    expect(next[2]).not.toBe(list[2]);
  });
});
