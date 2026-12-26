/** Google Analytics runs only after an explicit yes, and a no removes what it left behind. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let store: Record<string, string>;
let cleared: string[];
let win: any;

async function lib() {
  vi.resetModules();
  return { ...(await import("@/lib/analyticsConsent")), ...(await import("@/lib/analytics")) };
}

beforeEach(() => {
  store = {};
  cleared = [];
  win = {
    GA4_MEASUREMENT_ID: "G-TEST",
    gtag: vi.fn(),
    startAnalytics: vi.fn(),
    location: { hostname: "coffeeshop.chat", origin: "https://coffeeshop.chat" },
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", {
    title: "T",
    get cookie() { return "sessionHint=1; _ga=GA1.1.2; _ga_ABC=GS1; _gather=x"; },
    set cookie(v: string) { cleared.push(v); },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("analytics consent", () => {
  it("sends nothing before an answer", async () => {
    const { trackPageView, trackEvent, analyticsChoice } = await lib();
    trackPageView("/");
    trackEvent("x");
    expect(analyticsChoice()).toBeNull();
    expect(win.gtag).not.toHaveBeenCalled();
  });

  it("starts on yes and remembers it", async () => {
    const { setAnalyticsChoice, trackPageView } = await lib();
    setAnalyticsChoice("yes");
    expect(store["analytics-consent"]).toBe("yes");
    expect(win.startAnalytics).toHaveBeenCalledOnce();
    expect(win["ga-disable-G-TEST"]).toBe(false);
    trackPageView("/");
    expect(win.gtag).toHaveBeenCalled();
  });

  it("a later no stops events, switches Google's script off and removes only its cookies", async () => {
    const { setAnalyticsChoice, trackPageView } = await lib();
    setAnalyticsChoice("yes");
    setAnalyticsChoice("no");
    trackPageView("/");
    expect(win.gtag).not.toHaveBeenCalled();
    expect(win["ga-disable-G-TEST"]).toBe(true);
    expect(cleared).toContain("_ga=; path=/; max-age=0; domain=.coffeeshop.chat");
    expect(cleared).toContain("_ga_ABC=; path=/; max-age=0");
    expect(cleared.some((c) => /sessionHint|_gather/.test(c))).toBe(false);
  });

  it("waits while a chat is open, also when one chat replaces another", async () => {
    const { holdAnalyticsQuestion, analyticsQuestionHeld } = await lib();
    const first = holdAnalyticsQuestion();
    const second = holdAnalyticsQuestion();
    first();
    expect(analyticsQuestionHeld()).toBe(true);
    second();
    expect(analyticsQuestionHeld()).toBe(false);
  });

  it("still honours the choice for this page when storage is blocked", async () => {
    win.localStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const { setAnalyticsChoice, analyticsAllowed } = await lib();
    expect(analyticsAllowed()).toBe(false);
    setAnalyticsChoice("yes");
    expect(analyticsAllowed()).toBe(true);
  });
});
