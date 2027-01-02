// @vitest-environment jsdom
/**
 * The website as one of several devices of the same person (server:
 * liveConnections.ts). It names its tab, shows what was written elsewhere
 * without announcing it, and says when nobody is looking at it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const { invalidateQueries, unread, sound, notify } = vi.hoisted(() => ({
  invalidateQueries: vi.fn(), unread: { count: 0 }, sound: vi.fn(), notify: vi.fn(),
}));
vi.mock("@/contexts/UserContext", () => {
  const value = { user: { id: "me", username: "tester" } };
  return { useUser: () => value };
});
vi.mock("@/lib/notificationSound", () => ({
  getNotificationSettings: () => ({ soundEnabled: true, pushEnabled: true }), playNotificationSound: sound, showBrowserNotification: notify,
}));
vi.mock("@/lib/queryClient", () => ({ queryClient: { invalidateQueries, getQueryState: () => ({ data: unread }) } }));

import { useWebSocket, WebSocketProvider } from "@/contexts/WebSocketContext";
import { setOpenChat } from "@/lib/chatLists";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) { FakeWebSocket.instances.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; }
}
const all = () => FakeWebSocket.instances;
const latest = () => all()[all().length - 1];
const receive = (frame: object) => act(async () => latest().onmessage?.({ data: JSON.stringify(frame) }));
const admit = async () => {
  await act(async () => { latest().readyState = 1; latest().onopen?.(); });
  await receive({ type: "authenticated", userId: "me" });
};
const ended = (code: number, reason = "") => act(async () => { latest().readyState = 3; latest().onclose?.({ code, reason }); });
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const states = (ws = latest()) => ws.sent.filter((f) => f.type === "appState").map((f) => f.active);
let hidden = false;
const show = (visible: boolean) => act(async () => { hidden = !visible; document.dispatchEvent(new Event("visibilitychange")); });

let root: Root;
let heard: any[];
function Listener() {
  const { onMessage } = useWebSocket();
  React.useEffect(() => onMessage((m) => heard.push(m)), [onMessage]);
  return null;
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
  [invalidateQueries, sound, notify].forEach((mock) => mock.mockClear());
  FakeWebSocket.instances = [];
  heard = [];
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(React.createElement(WebSocketProvider, null, React.createElement(Listener))));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("names its tab, and keeps the name when it connects again", async () => {
  const tab = new URL(latest().url).searchParams.get("tab");
  expect(tab).toMatch(/^[\w-]{8,64}$/);
  await admit();
  await ended(1006);
  await pass(5000);
  expect(all()).toHaveLength(2);
  expect(new URL(latest().url).searchParams.get("tab")).toBe(tab);
});

it("shows a message of one's own from another device without announcing it", async () => {
  await admit();
  await receive({ type: "newMessage", message: { id: "1", senderId: "me", receiverId: "ben", content: "from my phone" } });
  expect(heard.map((m) => m.id)).toEqual(["1"]);
  expect(sound).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();

  await receive({ type: "newMessage", message: { id: "2", senderId: "ben", receiverId: "me", content: "hi", sender: { username: "Ben" } } });
  expect(heard.map((m) => m.id)).toEqual(["1", "2"]);
  expect(sound).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledTimes(1);
});

it("loads the chat list again when a chat was read elsewhere, and the unread count if the dot is on", async () => {
  await admit();
  invalidateQueries.mockClear();
  unread.count = 0;
  await receive({ type: "conversationRead", userId: "ben" });
  await pass(1000);
  expect(invalidateQueries.mock.calls.map(([f]) => f.queryKey)).toEqual([["/api/conversations"]]);
  invalidateQueries.mockClear();
  unread.count = 2;
  setOpenChat("ben"); // in front of the person here: this page marks it read itself
  await receive({ type: "conversationRead", userId: "ben" });
  await pass(1000);
  expect(invalidateQueries).not.toHaveBeenCalled();
  setOpenChat(null);
  await receive({ type: "conversationRead", userId: "ben" });
  await pass(1000);
  expect(invalidateQueries.mock.calls.map(([f]) => f.queryKey)).toEqual([["/api/conversations"], ["/api/messages/unread/count"]]);
});

describe("says whether anyone is looking", () => {
  it("nothing while the tab stays in front: the server assumes that", async () => {
    await admit();
    await pass(60_000);
    expect(states()).toEqual([]);
  });

  it("at once when the tab is hidden, and when it is back", async () => {
    await admit();
    await show(false);
    expect(states()).toEqual([false]);
    await pass(10_000);
    await show(true);
    expect(states()).toEqual([false, true]);
  });

  it("on a new connection that opens in a hidden tab", async () => {
    await show(false);
    await admit();
    expect(states()).toEqual([false]);
  });

  it("at most once in 10 s, ending with how it is: frames share the limit with messages", async () => {
    await admit();
    for (let i = 0; i < 6; i++) { await show(false); await pass(500); await show(true); await pass(500); }
    await show(false);
    expect(states()).toEqual([false]);
    await pass(10_000);
    expect(states()).toEqual([false]);
    await show(true);
    expect(states()).toEqual([false, true]);
  });
});

it("with too many tabs open, waits until this one is looked at instead of pushing out another", async () => {
  await admit();
  await show(false);
  await ended(4001, "Too many connections");
  await pass(10 * 60_000);
  expect(all()).toHaveLength(1);
  await show(true);
  expect(all()).toHaveLength(2);

  // Two windows side by side: this one stays visible, and is clicked.
  await admit();
  await ended(4001, "Too many connections");
  await pass(60_000);
  expect(all()).toHaveLength(2);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(all()).toHaveLength(3);
});

describe("when its sign-in has ended elsewhere (a password reset, for example)", () => {
  it("does not knock for ever, and asks once, which shows the sign-in page", async () => {
    await admit();
    invalidateQueries.mockClear();
    await ended(1008, "Session ended");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await pass(10 * 60_000);
    expect(all()).toHaveLength(1);
    expect(invalidateQueries.mock.calls.map(([f]) => f.queryKey)).toEqual([["/api/messages/unread/count"]]);
  });

  it("asks nothing when this page is signing out itself", async () => {
    await admit();
    invalidateQueries.mockClear();
    await ended(1008, "Session ended");
    await act(async () => root.render(null));
    await pass(10_000);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});

it("loads missed messages in a hidden tab only when it is looked at: loading a chat marks it read", async () => {
  await admit();
  await show(false);
  await ended(1006);
  await pass(5000);
  invalidateQueries.mockClear();
  await admit();
  await pass(5000);
  expect(invalidateQueries).not.toHaveBeenCalled();
  await show(true);
  expect(invalidateQueries.mock.calls.map(([f]) => f.queryKey)).toEqual([
    ["/api/messages"], ["/api/conversations"], ["/api/messages/unread/count"],
  ]);
  await show(false);
  await show(true);
  expect(invalidateQueries).toHaveBeenCalledTimes(3);
});
