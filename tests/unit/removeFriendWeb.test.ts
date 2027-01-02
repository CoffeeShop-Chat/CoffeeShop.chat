// @vitest-environment jsdom
/** Friends page → three dots → Remove friend; and who sees which friend control. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Friends from "@/pages/friends";
import { AddFriend } from "@/components/friends/AddFriend";
import { ActiveUsersTab } from "@/components/users/ActiveUsersTab";
import { ChatWindow } from "@/components/chat/ChatWindow";

const { api, toast } = vi.hoisted(() => ({ api: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: api, ApiError: class extends Error {}, queryClient: {} }));
vi.mock("@/contexts/WebSocketContext", () => ({
  useWebSocket: () => ({ isConnected: true, sendMessage: vi.fn(), onMessage: () => () => {}, onMessageSent: () => () => {}, onSignal: () => () => {} }),
}));
vi.mock("@/lib/analytics", () => ({ trackChatSessionStart: vi.fn(), trackChatMessage: vi.fn() }));
vi.mock("@/components/clickable-star-rating", () => ({ ClickableStarRating: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/hooks/useStartChat", () => ({ useStartChat: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ user: { id: "me", username: "self", isRegistered: true, interests: [] }, authReady: true }) }));
vi.mock("@/components/profile/LinkEmailModal", () => ({ LinkEmailModal: () => null }));

const person = (id: string, username: string) => ({
  id, username, avatarUrl: null, city: null, country: null, averageRating: 0, ratingCount: 0, isPro: false, interests: [],
});
let friends: ReturnType<typeof person>[];
let status: object;
let root: Root;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const mount = async (element: React.ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => root.render(React.createElement(QueryClientProvider, { client }, element)));
  await settle();
};
const named = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")]
    .find((b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const openMenu = async (name: string) => {
  // Radix opens its menu from the keyboard too; jsdom has no pointer events.
  await act(async () => {
    named(name)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
};
const askToRemove = async (username: string) => {
  await openMenu(`More options for ${username}`);
  await act(async () => named("Remove friend")!.click());
  await settle();
};
const confirmRemoval = async () => {
  await act(async () => named("Remove friend")!.click());
  await settle();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  document.body.innerHTML = "";
  friends = [person("u1", "CopperKettle-42"), person("u2", "SwiftPhoenix63")];
  status = { status: "none", canRequest: true };
  toast.mockReset();
  api.mockReset().mockImplementation(async (method: string, url: string) => {
    if (method === "DELETE") {
      friends = friends.filter((f) => f.id !== "u2");
      return Response.json({ ok: true });
    }
    if (url.startsWith("/api/friends/status/")) return Response.json(status);
    if (url.startsWith("/api/users/active")) {
      return Response.json({ users: [{ ...friends[1], section: "nearby" }], pagination: { page: 1, hasNext: false } });
    }
    if (url === "/api/users/u2") return Response.json(friends[1]);
    if (url.startsWith("/api/messages") || url.endsWith("/interests")) return Response.json([]);
    return Response.json(url === "/api/friends" ? { friends } : url === "/api/friends/requests" ? { requests: [] } : status);
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("asks first, then removes the person and says so", async () => {
  await mount(React.createElement(Friends));
  await askToRemove("SwiftPhoenix63");
  expect(document.body.textContent).toContain("Remove SwiftPhoenix63 as a friend?");
  expect(api.mock.calls.some(([m]) => m === "DELETE")).toBe(false);
  await confirmRemoval();
  expect(api).toHaveBeenCalledWith("DELETE", "/api/friends/u2", undefined);
  expect(document.body.textContent).not.toContain("SwiftPhoenix63");
  expect(document.body.textContent).toContain("CopperKettle-42");
  expect(toast).toHaveBeenCalledWith({ title: "SwiftPhoenix63 is no longer on your friends list." });
});

it("a failure stays in the dialog", async () => {
  await mount(React.createElement(Friends));
  await askToRemove("SwiftPhoenix63");
  api.mockRejectedValueOnce(new Error("offline"));
  await confirmRemoval();
  expect(document.querySelector("[role=alert]")?.textContent).toContain("Couldn’t remove SwiftPhoenix63.");
  expect(toast).not.toHaveBeenCalled();
});

it("Add friend is greyed out, with the reason, when only the other person may ask", async () => {
  status = { status: "none", canRequest: false };
  await mount(React.createElement(AddFriend, { userId: "u2", username: "SwiftPhoenix63" }));
  expect((named("Add friend") as HTMLButtonElement).disabled).toBe(true);
  expect(document.body.textContent).toContain("Only SwiftPhoenix63 can send a request.");
});

it("Add friend can be used otherwise", async () => {
  await mount(React.createElement(AddFriend, { userId: "u2", username: "SwiftPhoenix63" }));
  expect((named("Add friend") as HTMLButtonElement).disabled).toBe(false);
  expect(document.body.textContent).not.toContain("can send a request");
});

it.each([
  ["the chat menu", "Conversation options", () => React.createElement(ChatWindow, { userId: "u2", onBack: () => {} })],
  ["the Active list", "User options", () => React.createElement(ActiveUsersTab)],
])("%s offers Remove friend to friends only", async (_place, menu, element) => {
  await mount(element());
  await settle();
  await openMenu(menu);
  expect(named("Report") ?? named("Report User")).toBeDefined();
  expect(named("Remove friend")).toBeUndefined();

  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  status = { status: "friends", canRequest: false };
  await mount(element());
  await settle();
  await openMenu(menu);
  await act(async () => named("Remove friend")!.click());
  await settle();
  expect(document.body.textContent).toContain("Remove SwiftPhoenix63 as a friend?");
});
