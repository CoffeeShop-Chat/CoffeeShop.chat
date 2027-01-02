// @vitest-environment jsdom
/**
 * The replies under a post (found 2027-01-01): "1 reply" stood above "No replies
 * yet" until a reload, and the same words were shown while the replies were
 * loading and when loading them failed.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostItem } from "@/components/feed/PostItem";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: api, ApiError: class extends Error {} }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ user: { id: "me", username: "self" } }) }));

let root: Root;
let client: QueryClient;
const reply = (id: string) => ({ id, content: `reply ${id}`, createdAt: new Date().toISOString(), author: { id: "a", username: "Ann" } });
const post = (commentCount: number) => ({
  id: "p", content: "tea or coffee?", createdAt: new Date().toISOString(), commentCount, likeCount: 0, author: { id: "me", username: "self" },
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const render = (commentCount: number) => act(async () => root.render(React.createElement(QueryClientProvider, { client },
  React.createElement(PostItem, {
    post: post(commentCount) as any, currentUser: { id: "me" } as any, deletePostMutation: {} as any,
    onUserClick: vi.fn(), onIgnoreUser: vi.fn(), onReportPost: vi.fn(),
  }))));
const toggle = () => act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-toggle-comments-p"]')!.click());
const text = () => document.body.textContent ?? "";
const loads = () => api.mock.calls.filter(([method]) => method === "GET").length;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockReset();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  // The app's own default: nothing is stale until something says so.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("says the replies are loading, not that there are none", async () => {
  let answer!: (r: Response) => void;
  api.mockReturnValueOnce(new Promise((r) => { answer = r; }));
  await render(1);
  await toggle();
  expect(text()).toContain("Loading replies");
  expect(text()).not.toContain("No replies yet");
  await act(async () => answer(Response.json([reply("one")])));
  await settle();
  expect(text()).toContain("reply one");
  expect(text()).not.toContain("Loading replies");
});

it("says so when the replies cannot be loaded, and tries again on request", async () => {
  api.mockRejectedValueOnce(new Error("500: no"));
  await render(1);
  await toggle();
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t load the replies");
  expect(text()).not.toContain("No replies yet");
  api.mockResolvedValueOnce(Response.json([reply("one")]));
  await act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
  await settle();
  expect(text()).toContain("reply one");
});

it("says there are none only when the server says so", async () => {
  api.mockResolvedValueOnce(Response.json([]));
  await render(0);
  await toggle();
  await settle();
  expect(text()).toContain("No replies yet");
});

it("loads an open thread again when the post's reply count changes", async () => {
  api.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([reply("one")]));
  await render(0);
  await toggle();
  await settle();
  await render(1);
  await settle();
  expect(text()).toContain("reply one");
  expect(loads()).toBe(2);
  await render(1); // the next feed poll, nothing new
  await settle();
  expect(loads()).toBe(2);
});

it("loads nothing for a closed thread, and the current replies when it is opened again", async () => {
  api.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([reply("one")]));
  await render(0);
  await toggle();
  await settle();
  await toggle();
  await render(1);
  await settle();
  expect(loads()).toBe(1);
  await toggle();
  await settle();
  expect(text()).toContain("reply one");
  expect(text()).not.toContain("No replies yet");
});
