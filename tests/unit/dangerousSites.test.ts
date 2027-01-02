import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDangerousSites, dangerousSitesUrl, hasDangerousLink, loadDangerousSites, useDangerousSites,
} from "../../server/dangerousSites";

const filler = Array.from({ length: 10_000 }, (_, i) => `filler${i}.example.net`);
const LIST = [...filler, "evil.com", "www.bad-bank.top", "shop.hacked.org", "amazon.ie", "xn--e1afmkfd.example.org", "http://junk/x?y", "", "com"].join("\n");
const reply = (body: string, init: ResponseInit = {}) => vi.fn().mockResolvedValue(new Response(body, init));

afterEach(() => { clearDangerousSites(); vi.unstubAllEnvs(); });

describe("hasDangerousLink", () => {
  it("finds a listed site however it is written", async () => {
    await useDangerousSites(LIST);
    for (const text of [
      "https://evil.com/login?x=1", "EVIL.com", "see evil.com.", "http://login.evil.com:8080/a", "go to.evil.com",
      "user@evil.com", "bad-bank.top", "www.bad-bank.top", "ev​il.com", "ｅｖｉｌ．ｃｏｍ", "https://пример.example.org/",
      "http://shop.hacked.org",
    ]) expect(hasDangerousLink(text), text).toBe(true);
  });

  it("leaves everything else alone", async () => {
    await useDangerousSites(LIST);
    for (const text of [
      "", null, undefined, "hello there", "example.com", "notevil.com", "evil.com.example.org",
      "hacked.org", // only one address under it is listed
      "amazon.ie", // listed by mistake: on our own exception list
      "3.5 out of 10",
    ]) expect(hasDangerousLink(text), String(text)).toBe(false);
  });

  it("knows nothing before a list is loaded, and refuses nothing", () => {
    expect(hasDangerousLink("evil.com")).toBe(false);
  });
});

describe("loadDangerousSites", () => {
  it("loads the list, and keeps it when nothing changed", async () => {
    const first = reply(LIST, { headers: { etag: '"a"' } });
    expect(await loadDangerousSites("https://list.example/x", first)).toBe("loaded");
    const second = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    expect(await loadDangerousSites("https://list.example/x", second)).toBe("unchanged");
    expect(second.mock.calls[0][1].headers["If-None-Match"]).toBe('"a"');
    expect(hasDangerousLink("evil.com")).toBe(true);
  });

  it("keeps the last good list when a download fails or looks wrong", async () => {
    await useDangerousSites(LIST);
    for (const bad of [
      reply("not found", { status: 404 }), reply("<html>sorry</html>"), vi.fn().mockRejectedValue(new Error("offline")),
    ]) expect(await loadDangerousSites("https://list.example/x", bad)).toBe("failed");
    expect(hasDangerousLink("evil.com")).toBe(true);
  });
});

describe("dangerousSitesUrl", () => {
  it("is on in production, off elsewhere, and can be changed or switched off", () => {
    expect(dangerousSitesUrl(undefined, "production")).toMatch(/^https:\/\/phish\.co\.za\//);
    expect(dangerousSitesUrl(undefined, "test")).toBeNull();
    expect(dangerousSitesUrl("off", "production")).toBeNull();
    expect(dangerousSitesUrl("https://my.example/list.txt", "development")).toBe("https://my.example/list.txt");
    expect(dangerousSitesUrl("http://plain.example/list.txt", "production")).toBeNull();
  });
});
