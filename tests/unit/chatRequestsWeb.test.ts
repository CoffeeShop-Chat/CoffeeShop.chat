// @vitest-environment jsdom
/**
 * How many requests a chat makes. On 2026-12-30 a game of trivia used up an
 * account's 400 requests per 15 minutes and every tab but Duels answered 429.
 * The website made 11 requests per TriviaBot answer (the app about 20).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChatTab } from "@/components/chat/ChatTab";
import { refreshForMessage } from "@/lib/chatLists";

const { api, handlers, socket, me } = vi.hoisted(() => {
  const handlers = { message: new Set<(m: any) => void>(), sent: new Set<(m: any) => void>() };
  const on = (set: Set<(m: any) => void>) => (cb: (m: any) => void) => {
    set.add(cb);
    return () => set.delete(cb);
  };
  return {
    handlers,
    api: vi.fn(),
    me: { id: "me", username: "self" },
    socket: {
      isConnected: true, sendMessage: vi.fn(), onSignal: () => () => {},
      onMessage: on(handlers.message), onMessageSent: on(handlers.sent),
    },
  };
});
vi.mock("@/lib/queryClient", () => ({ apiRequest: api, ApiError: class extends Error {} }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ user: me, authReady: true }) }));
vi.mock("@/contexts/WebSocketContext", () => ({ useWebSocket: () => socket }));
vi.mock("@/lib/analytics", () => ({ trackChatSessionStart: vi.fn(), trackChatMessage: vi.fn() }));
vi.mock("@/components/clickable-star-rating", () => ({ ClickableStarRating: () => null }));
vi.mock("@/components/friends/AddFriend", () => ({ AddFriend: () => null }));
vi.mock("@/components/chat/voiceNote/VoiceNoteComposerButton", () => ({ VoiceNoteComposerButton: () => null }));

let root: Root;
let client: QueryClient;
let history: any[];

const incoming = (id: string, isRead = false) => ({
  id, senderId: "bot", receiverId: "me", content: id, messageType: "text", isRead,
  createdAt: new Date().toISOString(),
});
const advance = async (ms: number) => {
  for (let t = 0; t < ms; t += 50) await act(async () => { await vi.advanceTimersByTimeAsync(50); });
};
const count = (method: string, url: string) => api.mock.calls.filter(([m, u]) => m === method && u === url).length;
const arrive = async (message: any) => {
  await act(async () => {
    handlers.message.forEach(h => h(message));
    refreshForMessage(client, message, "me"); // MainApp does this for every message
  });
};
const openChat = async () => {
  localStorage.setItem("selectedChatUser", "bot");
  await act(async () => {
    root.render(React.createElement(QueryClientProvider, { client }, React.createElement(ChatTab)));
  });
  await advance(2000);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
    removeItem: (k: string) => stored.delete(k),
  });
  history = [incoming("old", true)];
  api.mockReset().mockImplementation(async (_method: string, url: string) => Response.json(
    url === "/api/conversations" || url.endsWith("/interests") ? [] :
    url === "/api/messages/bot" ? history :
    url === "/api/users/bot" ? { id: "bot", username: "TriviaBot", lastActive: new Date().toISOString() } : {}));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("marks a burst of messages read once and leaves the hidden list alone", async () => {
  await openChat();
  api.mockClear();
  await act(async () => handlers.sent.forEach(h => h({ ...incoming("mine"), senderId: "me", receiverId: "bot" })));
  await arrive(incoming("result"));
  await advance(100);
  await arrive(incoming("next question"));
  await advance(3000);
  expect(count("POST", "/api/messages/bot/read")).toBe(1);
  expect(count("GET", "/api/conversations")).toBe(0);
  expect(api.mock.calls.filter(([, url]) => !url.startsWith("/api/messages/bot"))).toEqual([]);
});

it("marks the message read when the chat is left at once", async () => {
  await openChat();
  await arrive(incoming("just in time"));
  expect(count("POST", "/api/messages/bot/read")).toBe(0);
  await act(async () => root.render(null));
  expect(count("POST", "/api/messages/bot/read")).toBe(1);
});

it("refreshes the unread count after opening a chat with unread messages", async () => {
  history = [incoming("waiting")];
  const invalidate = vi.spyOn(client, "invalidateQueries");
  await openChat();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/messages/unread/count"] });
});

// A tab may stay open on a computer while the person reads on the phone.
const look = (hidden: boolean) => act(async () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(hidden ? "hidden" : "visible");
  document.dispatchEvent(new Event("visibilitychange"));
});

it("marks nothing read and asks for nothing in a hidden tab; both follow when it is looked at", async () => {
  await openChat();
  await look(true);
  api.mockClear();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const listsAsked = () => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === "/api/messages/unread/count").length;
  for (const id of ["one", "two", "three"]) { await arrive(incoming(id)); await advance(3000); }
  expect(count("POST", "/api/messages/bot/read")).toBe(0);
  expect(listsAsked()).toBe(0);

  await look(false);
  await advance(3000);
  expect(count("POST", "/api/messages/bot/read")).toBe(1);
  expect(listsAsked()).toBe(1);
  vi.restoreAllMocks();
});

it("leaving a chat in a hidden tab does not mark what came meanwhile read", async () => {
  await openChat();
  await look(true);
  await arrive(incoming("unseen"));
  await act(async () => root.render(null));
  await advance(1000);
  expect(count("POST", "/api/messages/bot/read")).toBe(0);
  vi.restoreAllMocks();
});

it("asks whether the person may be rated only until the answer is yes", async () => {
  await openChat();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const asked = () => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === "/api/ratings/can-rate").length;
  const exchange = async (n: number) => {
    await act(async () => handlers.sent.forEach(h => h({ ...incoming(`mine ${n}`), senderId: "me", receiverId: "bot" })));
    await arrive(incoming(`theirs ${n}`));
    await advance(1000);
  };
  client.setQueryData(["/api/ratings/can-rate", "bot"], { canRate: false });
  await exchange(1);
  expect(asked()).toBe(2);
  client.setQueryData(["/api/ratings/can-rate", "bot"], { canRate: true });
  await exchange(2);
  expect(asked()).toBe(2);
});

// The account's 400 requests per 15 minutes are shared by all its devices.
it("asks for the unread count only when a message can have changed it", async () => {
  await openChat();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const asked = (key: string) => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === key).length;
  const counts = () => asked("/api/messages/unread/count");
  // Something else is unread all along: that is no reason to ask either.
  client.setQueryData(["/api/messages/unread/count"], { count: 1 });
  await advance(100);

  await arrive(incoming("in the open chat"));
  await advance(3000);
  await arrive({ ...incoming("mine, from the phone"), senderId: "me", receiverId: "someone" });
  await advance(3000);
  expect(counts()).toBe(0);
  expect(asked("/api/conversations")).toBeGreaterThanOrEqual(2); // the list shows them

  await arrive({ ...incoming("from someone else"), senderId: "someone" });
  await advance(3000);
  expect(counts()).toBe(1);

  // A count that was read in between is put right once the chat is marked read.
  await arrive(incoming("in the open chat again"));
  await advance(100);
  client.setQueryData(["/api/messages/unread/count"], { count: 2 });
  await advance(3000);
  expect(counts()).toBe(2);

  // Once the chat is left, its messages count again.
  await act(async () => root.render(null));
  await arrive(incoming("after leaving"));
  await advance(3000);
  expect(counts()).toBe(3);
});
