/** On a server without the sign-up check, the website never contacts Cloudflare. */
import { afterEach, expect, it, vi } from "vitest";
import { getHumanCheckToken } from "@/lib/humanCheck";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["the server asks for no check", async () => new Response(JSON.stringify({ siteKey: null }))],
  ["the server's check is broken", async () => new Response("{}", { status: 503 })],
  ["the request fails", async () => { throw new Error("offline"); }],
])("loads nothing and gives no token when %s", async (_name, reply) => {
  const fetchMock = vi.fn(reply);
  const createElement = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", { createElement });
  expect(await getHumanCheckToken()).toBeUndefined();
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/signup/check", { cache: "no-store" });
  expect(createElement).not.toHaveBeenCalled();
});
