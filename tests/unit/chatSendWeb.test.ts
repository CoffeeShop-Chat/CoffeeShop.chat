// @vitest-environment jsdom
/**
 * What the web chat does when a send does not simply succeed (found 2027-01-01):
 * a refused message took the typed words with it, a lost confirmation left the
 * message on screen twice, and "Unable to send…" stayed after the other person
 * had written again.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChatWindow } from "@/components/chat/ChatWindow";

const { api, handlers, socket, me } = vi.hoisted(() => {
  const handlers = { message: new Set<(m: any) => void>(), sent: new Set<(m: any) => void>(), signal: new Set<(m: any) => void>() };
  const on = (set: Set<(m: any) => void>) => (cb: (m: any) => void) => { set.add(cb); return () => { set.delete(cb); }; };
  return {
    handlers, api: vi.fn(), me: { id: "me", username: "self" },
    socket: { isConnected: true, sendMessage: vi.fn(), onMessage: on(handlers.message), onMessageSent: on(handlers.sent), onSignal: on(handlers.signal) },
  };
});
vi.mock("@/lib/queryClient", () => ({ apiRequest: api, ApiError: class extends Error {} }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ user: me, authReady: true }) }));
vi.mock("@/contexts/WebSocketContext", () => ({ useWebSocket: () => ({ ...socket }) }));
vi.mock("@/lib/analytics", () => ({ trackChatSessionStart: vi.fn(), trackChatMessage: vi.fn() }));
vi.mock("@/components/clickable-star-rating", () => ({ ClickableStarRating: () => null }));
vi.mock("@/components/friends/AddFriend", () => ({ AddFriend: () => null }));
vi.mock("@/components/chat/voiceNote/VoiceNoteComposerButton", () => ({ VoiceNoteComposerButton: () => null }));

let root: Root;
let client: QueryClient;
let history: any[];
let name: string;
const message = (id: string, content: string, senderId = "other") => ({
  id, content, senderId, receiverId: senderId === "me" ? "other" : "me", messageType: "text", isRead: true, createdAt: new Date().toISOString(),
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const input = () => document.querySelector("input")!;
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const press = () => act(async () => document.querySelector<HTMLButtonElement>('button[title="Send message"]')!.click());
const write = async (text: string) => { await type(text); await press(); };
const bubbles = (text: string) => [...document.querySelectorAll('[id^="chat-message-"]')].filter((el) => el.textContent?.includes(text)).length;
const refuse = (call: number, text: string) => act(async () => {
  const [receiverId, , clientId] = socket.sendMessage.mock.calls[call];
  handlers.signal.forEach((h) => h({ type: "error", message: text, receiverId, clientId }));
});
const render = (userId = "other") => act(async () =>
  root.render(React.createElement(QueryClientProvider, { client }, React.createElement(ChatWindow, { userId, onBack: vi.fn() }))));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  socket.sendMessage.mockReset();
  socket.isConnected = true;
  history = [message("old", "3", "me")];
  name = "Sam";
  api.mockReset().mockImplementation(async (_method: string, url: string) => Response.json(
    url.endsWith("/interests") ? [] : url === "/api/messages/other" ? history :
    url === "/api/users/other" ? { id: "other", username: name, lastActive: new Date().toISOString() } : {}));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
const open = async () => { await render(); await settle(); };

it("gives the words back when the server refuses the message", async () => {
  await open();
  await write("a long thought");
  expect(input().value).toBe("");
  await refuse(0, "You're sending messages too quickly to this person. Please slow down.");
  expect(input().value).toBe("a long thought");
  expect(bubbles("a long thought")).toBe(0);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/too quickly/);
});

it("does not overwrite what was typed since", async () => {
  await open();
  await write("first");
  await type("second, half typ");
  await refuse(0, "Unable to send message to this user");
  expect(input().value).toBe("second, half typ");
});

it("does not put a tapped trivia answer in the box", async () => {
  name = "TriviaBot";
  history = [message("q", "Here's an easy question about Food:\n\nWhich?\n\n1. Tea\n2. Milk\n3. Rice\n4. Salt\n\nType the number (1-4) of your answer!")];
  await open();
  await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="trivia-option-1"]')!.click());
  await refuse(0, "You're sending messages too quickly to this person. Please slow down.");
  expect(input().value).toBe("");
});

it("shows a message once when its confirmation was lost and the chat is loaded again", async () => {
  await open();
  await write("3"); // the same words as an older message
  expect(bubbles("3")).toBe(2);
  history = [...history, message("new", "3", "me")];
  await act(async () => { await client.invalidateQueries({ queryKey: ["/api/messages", "other"] }); });
  await settle();
  expect(bubbles("3")).toBe(2);
  expect(document.querySelector('[id^="chat-message-temp-"]')).toBeNull();
});

it("confirms one of two identical messages at a time", async () => {
  await open();
  const now = vi.spyOn(Date, "now");
  for (const at of [1000, 2000]) { now.mockReturnValue(at); await write("same words"); }
  now.mockRestore();
  await act(async () => handlers.sent.forEach((h) => h(message("first", "same words", "me"))));
  expect([...document.querySelectorAll('[id^="chat-message-"]')].map((el) => el.id)).toEqual([
    "chat-message-old", "chat-message-first", "chat-message-temp-2000",
  ]);
});

it("keeps a message on screen while the loaded chat does not have it", async () => {
  await open();
  await write("on its way");
  await act(async () => { await client.invalidateQueries({ queryKey: ["/api/messages", "other"] }); });
  await settle();
  expect(bubbles("on its way")).toBe(1);
});

it("takes the refusal away when the other person writes", async () => {
  await open();
  await write("are you there?");
  await refuse(0, "Unable to send message to this user");
  await act(async () => handlers.message.forEach((h) => h(message("hello", "hello again"))));
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("reads the friend state again after a lost connection", async () => {
  await open();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const asked = () => invalidate.mock.calls.filter(([f]) => JSON.stringify(f?.queryKey) === '["friend-status","other"]').length;
  socket.isConnected = false;
  await render();
  expect(asked()).toBe(0);
  socket.isConnected = true;
  await render();
  expect(asked()).toBe(1);
});

it("shows a message from one's other device in the open chat", async () => {
  await open();
  await act(async () => handlers.message.forEach((h) => h(message("phone", "typed on the phone", "me"))));
  expect(bubbles("typed on the phone")).toBe(1);
});

it("shows a message once when the live copy comes before the answer to the request", async () => {
  await open();
  socket.isConnected = false;
  await render();
  let answer = (_: Response) => {};
  const usual = api.getMockImplementation()!;
  api.mockImplementation((method: string, url: string) =>
    method === "POST" && url === "/api/messages" ? new Promise<Response>((resolve) => { answer = resolve; }) : usual(method, url));
  await write("sent while reconnecting");
  const saved = message("saved", "sent while reconnecting", "me");
  await act(async () => handlers.message.forEach((h) => h(saved)));
  await act(async () => answer(Response.json(saved)));
  await settle();
  expect(bubbles("sent while reconnecting")).toBe(1);
});
