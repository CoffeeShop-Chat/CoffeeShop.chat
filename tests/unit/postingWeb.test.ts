// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { queryClient, setCsrfTokenGetter } from "@/lib/queryClient";
import { UserProvider } from "@/contexts/UserContext";
import { FeedTab } from "@/components/feed/FeedTab";
import { ProfileTab } from "@/components/profile/ProfileTab";

vi.mock("@/lib/analytics", () => ({
  trackUserCreated: vi.fn(), setUserProperties: vi.fn(), trackFeedPostViewed: vi.fn(), trackFeedPostCreated: vi.fn(),
  analyticsUserProperties: vi.fn(() => ({ user_type: "anonymous" })),
}));
vi.mock("@/lib/webPush", () => ({ isWebPushConfigured: () => false }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({theme: "light"}) }));
vi.mock("@/components/badges/BadgeProgress", () => ({ BadgeProgress: () => null }));
vi.mock("@/components/profile/LinkEmailModal", () => ({ LinkEmailModal: () => null }));
// Use native dropdowns in jsdom. Keep the real picker, including its
// confirmation and close handlers, and the real Radix dialog portal.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, disabled, onValueChange, children }: any) => React.createElement("select", {
    value, disabled, onChange: (event: any) => onValueChange(event.target.value),
  }, React.createElement("option", { value: "" }), children),
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, value }: any) => React.createElement("option", { value }, children),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

let root: Root;
let container: HTMLDivElement;
const me = { id: "a", username: "tester", city: "Mumbai", country: "India", locationVersion: "v1", newAccountPostLimit: 3, interests: [] };
const post = { id: "p", author: { id: "b", username: "reader" }, content: "Mumbai post", likeCount: 2 };
const api = vi.fn();
const setDraft = vi.fn();

function render(profile = false) {
  const tab = profile ? React.createElement(ProfileTab) :
    React.createElement(FeedTab, { newPost: "saved draft", setNewPost: setDraft });
  return act(async () => root.render(React.createElement(QueryClientProvider, { client: queryClient },
    React.createElement(UserProvider, { children: tab }))));
}
const button = (selector: string) => container.querySelector(selector) as HTMLButtonElement;
const submit = () => button('[data-testid="button-submit-post"]');
const click = (target: HTMLButtonElement) => act(async () => target.click());
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise(r => setTimeout(r, 5)); });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const name of ["localStorage", "sessionStorage"]) {
    const data = new Map<string, string>();
    vi.stubGlobal(name, {
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
      getItem: (key: string) => data.get(key) ?? null,
    });
  }
  localStorage.setItem("sessionToken", "legacy");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  setCsrfTokenGetter(() => "csrf");
  setDraft.mockClear();
  api.mockReset().mockImplementation(async url => {
    if (url === "/api/users/me") return Response.json(me);
    if (url === "/api/csrf-token") return Response.json({ csrfToken: "csrf", userId: me.id });
    if (url === "/api/posts/local") return Response.json([post]);
    return Response.json({});
  });
  vi.stubGlobal("fetch", api);
});
afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
});

it("shows city scope and the new account limit before posting", async () => {
  await render(false);
  await settle();
  expect(container.textContent).toContain("city only");
  // The line under the posts said "50 km" for a city feed (found 2027-01-01).
  expect(container.textContent).toContain("showing latest 100 · city only");
  expect(container.textContent).not.toContain("50 km");
  expect(container.textContent).toContain("3 posts every 15 minutes");
});

it("keeps a refused city picker open and requires confirmation on the feed", async () => {
  await render(true);
  await settle();
  expect(localStorage.getItem("sessionToken")).toBeNull();
  await click([...container.querySelectorAll("button")].find(b => b.textContent === "City")!);
  const dropdowns = document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select');
  const choose = (index: number, value: string) => act(async () => {
    dropdowns[index].value = value;
    dropdowns[index].dispatchEvent(new Event("change", { bubbles: true }));
  });
  await choose(0, "India");
  await choose(1, "Delhi");
  const confirm = () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-location"]')!;
  let resolve!: (r: Response) => void;
  api.mockReturnValueOnce(new Promise<Response>(r => { resolve = r; }));
  await click(confirm());
  expect(confirm().disabled).toBe(true);
  await act(async () => resolve(Response.json({ code: "LOCATION_LIMIT", message: "Try again in 8 minutes." }, { status: 429 })));
  await settle();
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toMatch(/8 minutes.*Mumbai/);
  await render();
  await settle();
  expect(submit().disabled).toBe(true);
  await click(button('[role="alert"] button'));
  expect(submit().disabled).toBe(false);
  expect(api.mock.calls.filter(([url]) => url === "/api/posts")).toHaveLength(0);
});

it("names the 50 km range under a GPS feed", async () => {
  api.mockImplementation(async url => Response.json(
    url === "/api/users/me" ? { ...me, city: null, country: null, latitude: 23.8, longitude: 90.4 } :
    url === "/api/csrf-token" ? { csrfToken: "csrf", userId: me.id } :
    url === "/api/posts/local" ? [post] : {}));
  await render();
  await settle();
  expect(container.textContent).toContain("showing latest 100 · 50 km");
});

it("brings the location settings into view after Change, and only then", async () => {
  const shown: string[] = [];
  HTMLElement.prototype.scrollIntoView = function () { shown.push(this.textContent ?? ""); };
  await render(true);
  await settle();
  expect(shown).toEqual([]);
  await render();
  await settle();
  const change = [...container.querySelectorAll("a")].find(a => a.textContent === "Change")!;
  expect(change.getAttribute("href")).toBe("#profile");
  await act(async () => change.click());
  await render(true);
  await settle();
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatch(/^Location/);
  await render();
  await render(true);
  await settle();
  expect(shown).toHaveLength(1);
});

it("keeps a draft and hides the previous feed on a stale destination", async () => {
  await render();
  await settle();
  expect(container.textContent).toContain("Mumbai post");
  api.mockResolvedValueOnce(Response.json({ code: "LOCATION_CHANGED", message: "Moved" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...me, city: "Delhi", locationVersion: "v2" }))
    .mockReturnValueOnce(new Promise(() => {}));
  await click(submit());
  await settle();
  expect(container.textContent).toContain("Posting from Delhi");
  expect(container.textContent).not.toContain("Mumbai post");
  expect(submit().disabled).toBe(true);
  expect(setDraft).not.toHaveBeenCalled();
  expect(JSON.parse(api.mock.calls.find(([url]) => url === "/api/posts")![1].body)).toEqual({
    content: "saved draft", expectedLocationVersion: "v1",
  });
});

it("shows a like immediately, rolls back failure and applies the server count", async () => {
  await render();
  await settle();
  const heart = () => button('[data-testid="like-p"]');
  let resolve!: (r: Response) => void;
  api.mockReturnValueOnce(new Promise<Response>(r => { resolve = r; }));
  await click(heart());
  await settle();
  expect(heart().disabled).toBe(true);
  expect(heart().textContent).toBe("3");
  await act(async () => resolve(Response.json({ message: "retry" }, { status: 429 })));
  await settle();
  expect(heart().textContent).toBe("2");
  api.mockResolvedValueOnce(Response.json({ liked: true, likeCount: 4 }));
  await click(heart());
  await settle();
  expect(heart().textContent).toBe("4");
  expect(heart().getAttribute("aria-pressed")).toBe("true");
  api.mockResolvedValueOnce(Response.json({ liked: false, likeCount: 3 }));
  await click(heart());
  await settle();
  expect(heart().textContent).toBe("3");
  expect(api.mock.calls.at(-1)?.[1].method).toBe("DELETE");
});
