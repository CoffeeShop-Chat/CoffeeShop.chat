/**
 * Google Analytics must never see an address that holds a token or the admin
 * panel's private address (found 2026-12-26: every page's full address was
 * sent, and Google's script also reads the address by itself).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_PATHS, analyticsPath, trackPageView } from "@/lib/analytics";
import { ANALYTICS_CONSENT_KEY } from "@/lib/analyticsConsent";
import { ADMIN_PANEL_PATH_META } from "@shared/adminPanelPath";

const html = readFileSync("client/index.html", "utf8").replace("%VITE_GA4_MEASUREMENT_ID%", "G-TEST");
const loader = html.split("<script>").slice(1).map(s => s.split("</script>")[0]).find(s => s.includes("gtag/js"))!;

/** Runs the page's own loader against a stand-in browser. */
function load(path: string, { admin = false, referrer = "", choice = "yes" as string | null } = {}) {
  const scripts: string[] = [];
  let onLoad = () => {};
  const window: any = {
    location: { pathname: path, origin: "https://chat.test", href: `https://chat.test${path}?secret=1#x` },
    localStorage: { getItem: (key: string) => (key === ANALYTICS_CONSENT_KEY ? choice : null) },
    addEventListener: (_: string, fn: () => void) => { onLoad = fn; },
  };
  const document = {
    referrer,
    querySelector: (q: string) => (admin && q.includes(`"${ADMIN_PANEL_PATH_META}"`) ? {} : null),
    createElement: () => ({}),
    head: { appendChild: (s: any) => scripts.push(s.src) },
  };
  // `dataLayer` is a bare global in the loader; the proxy resolves it on window.
  const scope = new Proxy(window, { has: (t, k) => k in t || k === "dataLayer" });
  new Function("scope", "window", "document", `with (scope) { ${loader} }`)(scope, window, document);
  onLoad();
  return { scripts, sent: JSON.stringify((window.dataLayer ?? []).map((a: any) => [...a])), gtag: window.gtag, start: window.startAnalytics };
}

afterEach(() => vi.unstubAllGlobals());

describe("the loader in index.html", () => {
  it.each(["/magic-link/tok123", "/verify-email/tok123", "/password-reset/tok123", "/somewhere-else"])(
    "does not load Google's script on %s", path => {
      const page = load(path);
      expect(page.scripts).toEqual([]);
      expect(page.gtag).toBeUndefined();
    });
  it("does not load on the admin panel's page, whatever its address", () => {
    expect(load("/", { admin: true }).scripts).toEqual([]);
  });
  it.each([null, "no"])("loads nothing from Google while the choice is %s, but can be started", choice => {
    const page = load("/", { choice });
    expect(page.scripts).toEqual([]);
    expect(page.gtag).toBeUndefined();
    expect(page.start).toBeTypeOf("function");
  });
  it("cannot be started at all on a page that holds a token", () => {
    expect(load("/magic-link/tok123").start).toBeUndefined();
  });
  it("does not contact Google early through a connection hint", () => {
    expect(html).not.toMatch(/rel="(?:preconnect|dns-prefetch)"/);
  });
  it("sends a clean address and hides our own previous page", () => {
    const page = load("/about/", { referrer: "https://chat.test/magic-link/tok123" });
    expect(page.scripts).toHaveLength(1);
    expect(page.sent).toContain('"page_location":"https://chat.test/about"');
    expect(page.sent).not.toMatch(/tok123|secret/);
  });
  it("keeps the website a visitor came from", () => {
    expect(load("/", { referrer: "https://news.test/" }).sent).toContain('"page_referrer":"https://news.test/"');
  });
  it("uses the same list of pages as the app", () => {
    const list = loader.match(/publicPages = (\[.*?\])/)![1].replace(/'/g, '"');
    expect(JSON.parse(list)).toEqual(ANALYTICS_PATHS);
  });
});

describe("trackPageView", () => {
  it.each(["/magic-link/t", "/verify-email/t", "/password-reset/t", "/private-panel", "/private-panel/reset-password/t"])(
    "reports nothing for %s", path => expect(analyticsPath(path)).toBeNull());

  it("reports only the path of a public page", () => {
    const gtag = vi.fn();
    vi.stubGlobal("window", { gtag, localStorage: { getItem: () => "yes" }, GA4_MEASUREMENT_ID: "G-TEST", location: { origin: "https://chat.test" } });
    vi.stubGlobal("document", { title: "T" });
    trackPageView("/friends?with=abc#x");
    expect(gtag).toHaveBeenCalledWith("event", "page_view",
      { page_location: "https://chat.test/friends", page_path: "/friends", page_title: "T" });
    gtag.mockClear();
    trackPageView("/password-reset/tok123");
    expect(gtag).not.toHaveBeenCalled();
  });
});
