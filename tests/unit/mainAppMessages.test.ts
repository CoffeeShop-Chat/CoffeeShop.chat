// @vitest-environment jsdom
/** The signed-in page hears every message, whatever tab is open, and keeps the
 *  chat list and the unread dot fresh. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { handlers } = vi.hoisted(() => ({ handlers: new Set<(m: any) => void>() }));
vi.mock("@/contexts/WebSocketContext", () => ({
  useWebSocket: () => ({ onMessage: (cb: (m: any) => void) => { handlers.add(cb); return () => handlers.delete(cb); } }),
}));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ user: { id: "me" } }) }));
vi.mock("@/components/main/TabNavigation", () => ({ TabNavigation: () => null }));
vi.mock("@/lib/lazyWithReload", () => ({ lazyWithReload: () => () => null }));
import { MainApp } from "@/components/main/MainApp";

let root: Root;
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("refreshes the list and the unread count for someone else's message, only the list for one's own", async () => {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const keys = () => invalidate.mock.calls.splice(0).map(([f]) => f?.queryKey?.[0]);
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(React.createElement(QueryClientProvider, { client }, React.createElement(MainApp))));
  const arrive = (senderId: string) => act(async () => { handlers.forEach((h) => h({ senderId })); vi.advanceTimersByTime(1000); });
  await arrive("ben");
  expect(keys()).toEqual(["/api/conversations", "/api/messages/unread/count"]);
  await arrive("me");
  expect(keys()).toEqual(["/api/conversations"]);
});
