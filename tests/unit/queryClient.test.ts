import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  apiRequest,
  getQueryFn,
  setAdminCsrfTokenGetter,
  setAdminCsrfTokenRefresher,
  setCsrfTokenGetter,
  setCsrfTokenRefresher,
  setSessionExpiredHandler,
} from "../../client/src/lib/queryClient";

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

// A browser can hold two independent sessions at once: a regular user
// (sessionToken cookie) and an admin (adminSessionToken cookie). Each has its own
// CSRF token, and the server checks an /api/admin/* request against the admin's.
describe("apiRequest — admin and user sessions side by side", () => {
  let onExpired: ReturnType<typeof vi.fn>;
  let fetchMock: ReturnType<typeof vi.fn>;

  const sentCsrfToken = () =>
    (fetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers["X-CSRF-Token"];

  beforeEach(() => {
    onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
    fetchMock = vi.fn(async () => fakeRes(200, "{}"));
    vi.stubGlobal("fetch", fetchMock);
    // Registration order of the real app: the admin page (child) first, then the
    // app shell's user-token setup (parent effect runs last).
    setAdminCsrfTokenGetter(() => "admin-token");
    setAdminCsrfTokenRefresher(async () => {});
    setCsrfTokenGetter(() => "user-token");
    setCsrfTokenRefresher(async () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAdminCsrfTokenGetter(() => null);
    setCsrfTokenGetter(() => null);
  });

  it("sends the admin's CSRF token on an admin request, even with a user signed in", async () => {
    await apiRequest("PUT", "/api/admin/join-policy", { rule: "code" });
    expect(sentCsrfToken()).toBe("admin-token");
  });

  it("sends the user's CSRF token on a user request, even with an admin signed in", async () => {
    await apiRequest("POST", "/api/posts", { content: "hello" });
    expect(sentCsrfToken()).toBe("user-token");
  });

  it("keeps the user's token when the admin page unregisters its own", async () => {
    setAdminCsrfTokenGetter(() => null);
    await apiRequest("POST", "/api/posts", { content: "hello" });
    expect(sentCsrfToken()).toBe("user-token");
  });

  it("asks the admin refresher, not the user's, when the admin token is missing", async () => {
    let adminToken: string | null = null;
    const userRefresh = vi.fn(async () => {});
    setAdminCsrfTokenGetter(() => adminToken);
    setAdminCsrfTokenRefresher(async () => { adminToken = "fresh-admin-token"; });
    setCsrfTokenRefresher(userRefresh);

    await apiRequest("DELETE", "/api/admin/posts/1");

    expect(sentCsrfToken()).toBe("fresh-admin-token");
    expect(userRefresh).not.toHaveBeenCalled();
  });

  it("refreshes once for an activity update rejected by CSRF protection", async () => {
    const refresh = vi.fn(async () => "new-admin-token");
    setAdminCsrfTokenRefresher(refresh);
    fetchMock.mockResolvedValueOnce(Response.json({message:"Invalid CSRF token"},{status:403}));
    await apiRequest("POST", "/api/admin/session/activity", { id:"same-session" });
    expect(refresh).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentCsrfToken()).toBe("admin-token");
    expect(fetchMock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("new-admin-token");
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
  });

  it("retries once with the returned user token before React has rerendered", async () => {
    const refresh = vi.fn(async () => "fresh");
    setCsrfTokenRefresher(refresh);
    fetchMock.mockResolvedValueOnce(Response.json({ code: "CSRF_INVALID" }, { status: 403 }));
    await apiRequest("POST", "/api/posts", { content: "draft" });
    expect(refresh).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("fresh");
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
  });

  it.each(["CSRF_INVALID", "RESTRICTED"])("never loops or replays a policy denial (%s)", async code => {
    setCsrfTokenRefresher(async () => "fresh");
    fetchMock.mockImplementation(async () => Response.json({ code }, { status: 403 }));
    await expect(apiRequest("POST", "/api/posts", { content: "draft" })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(code === "CSRF_INVALID" ? 2 : 1);
  });

  it("does not sign the regular user out when an admin request answers 401", async () => {
    fetchMock.mockResolvedValueOnce(fakeRes(401, JSON.stringify({ message: "Invalid or expired admin session" })));
    await expect(apiRequest("PUT", "/api/admin/join-policy", { rule: "code" })).rejects.toThrow();
    expect(onExpired).not.toHaveBeenCalled();
  });

  it("still signs the user out when a user request answers 401", async () => {
    fetchMock.mockResolvedValueOnce(fakeRes(401));
    await expect(apiRequest("POST", "/api/posts", { content: "hello" })).rejects.toThrow(/session expired/i);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });
});
