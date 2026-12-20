import { describe, it, expect, beforeEach } from "vitest";
import { SessionCache, sessionCacheTtlMs } from "../../server/sessionCache";

const user = (id: string) => ({ id, username: id } as any);
const later = (ms: number) => Date.now() + ms;

describe("SessionCache", () => {
  let now: number;
  let cache: SessionCache;
  beforeEach(() => {
    now = 1_000_000;
    cache = new SessionCache({ ttlMs: 5000, maxEntries: 3, now: () => now });
  });

  it("serves a stored user until the TTL passes", () => {
    const t = cache.beginLoad();
    cache.set("tok", user("u1"), later(3_600_000), t);
    expect(cache.get("tok")?.id).toBe("u1");
    now += 4999;
    expect(cache.get("tok")?.id).toBe("u1");
    now += 2;
    expect(cache.get("tok")).toBeUndefined();
  });

  it("never serves a session past its own expiry", () => {
    const t = cache.beginLoad();
    cache.set("tok", user("u1"), now + 1000, t);
    now += 1000;
    expect(cache.get("tok")).toBeUndefined();
  });

  it("drops every token of a user on invalidateUser", () => {
    const t = cache.beginLoad();
    cache.set("a", user("u1"), later(3_600_000), t);
    cache.set("b", user("u1"), later(3_600_000), t);
    cache.set("c", user("u2"), later(3_600_000), t);
    cache.invalidateUser("u1");
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")?.id).toBe("u2");
  });

  it("drops one token on invalidateToken", () => {
    const t = cache.beginLoad();
    cache.set("a", user("u1"), later(3_600_000), t);
    cache.invalidateToken("a");
    expect(cache.get("a")).toBeUndefined();
  });

  it("refuses to store a load that started before an invalidation of that user", () => {
    const t = cache.beginLoad();       // request A starts reading the user
    now += 1;
    cache.invalidateUser("u1");        // request B logs out / updates the user
    now += 1;
    cache.set("tok", user("u1"), later(3_600_000), t); // A finishes with the old row
    expect(cache.get("tok")).toBeUndefined();
  });

  it("refuses to store a load that started before that token was revoked", () => {
    const t = cache.beginLoad();
    now += 1;
    cache.invalidateToken("tok");
    now += 1;
    cache.set("tok", user("u1"), later(3_600_000), t);
    expect(cache.get("tok")).toBeUndefined();
  });

  it("keeps at most maxEntries, dropping the oldest", () => {
    const t = cache.beginLoad();
    for (const k of ["a", "b", "c", "d"]) cache.set(k, user(k), later(3_600_000), t);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("d")?.id).toBe("d");
    expect(cache.size()).toBe(3);
  });

  it("stores nothing when the TTL is 0", () => {
    const off = new SessionCache({ ttlMs: 0, maxEntries: 10, now: () => now });
    off.set("tok", user("u1"), later(3_600_000), off.beginLoad());
    expect(off.get("tok")).toBeUndefined();
  });
});

describe("SessionCache isolation", () => {
  it("hands out copies, so one request cannot change another's user", () => {
    const cache = new SessionCache({ ttlMs: 5000, maxEntries: 10 });
    const original = { id: "u1", username: "a" } as any;
    cache.set("tok", original, Date.now() + 60_000, cache.beginLoad());
    original.username = "changed after set";
    const first = cache.get("tok")!;
    first.username = "changed by a route";
    expect(cache.get("tok")!.username).toBe("a");
  });
});

describe("sessionCacheTtlMs", () => {
  it("defaults to 5000", () => expect(sessionCacheTtlMs(undefined)).toBe(5000));
  it("accepts 0 to switch the cache off", () => expect(sessionCacheTtlMs("0")).toBe(0));
  it("accepts a whole number up to a minute", () => expect(sessionCacheTtlMs("2000")).toBe(2000));
  it("ignores junk, negatives and huge values", () => {
    expect(sessionCacheTtlMs("abc")).toBe(5000);
    expect(sessionCacheTtlMs("-5")).toBe(5000);
    expect(sessionCacheTtlMs("999999")).toBe(5000);
  });
});
