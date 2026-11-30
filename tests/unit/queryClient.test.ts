import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getQueryFn, setSessionExpiredHandler } from "../../client/src/lib/queryClient";

// Minimal stand-in for fetch's Response covering the surface getQueryFn +
// throwIfResNotOk touch (status/ok/text/json/statusText) — avoids depending on a
// global Response in the node test env.
function fakeRes(status: number, body = ""): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    text: async () => body,
    json: async () => JSON.parse(body || "null"),
  } as unknown as Response;
}

// getQueryFn returns a TanStack QueryFunction; we only feed it queryKey.
const ctx = (key: string) => ({ queryKey: [key] }) as never;

function stubFetch(res: Response) {
  vi.stubGlobal("fetch", vi.fn(async () => res));
}

describe("getQueryFn — 401 handling", () => {
  let onExpired: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returnNull-mode: a 401 resolves to null and does NOT trigger logout", async () => {
    stubFetch(fakeRes(401));
    const result = await getQueryFn({ on401: "returnNull" })(ctx("/api/optional"));
    expect(result).toBeNull();
    expect(onExpired).not.toHaveBeenCalled();
  });

  it("throw-mode: a 401 triggers the session-expired handler and rejects", async () => {
    stubFetch(fakeRes(401));
    await expect(getQueryFn({ on401: "throw" })(ctx("/api/authed"))).rejects.toThrow(/session expired/i);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it("returns parsed JSON on success without touching the handler", async () => {
    stubFetch(fakeRes(200, JSON.stringify({ ok: true })));
    const result = await getQueryFn({ on401: "throw" })(ctx("/api/authed"));
    expect(result).toEqual({ ok: true });
    expect(onExpired).not.toHaveBeenCalled();
  });

  it("does not trigger logout on a non-401 error (e.g. 500)", async () => {
    stubFetch(fakeRes(500, "boom"));
    await expect(getQueryFn({ on401: "throw" })(ctx("/api/authed"))).rejects.toThrow();
    expect(onExpired).not.toHaveBeenCalled();
  });
});
