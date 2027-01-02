// @vitest-environment jsdom
/**
 * The admin panel's SupportBot tab. The server counts how often SupportBot was asked a
 * question and how often it had no answer; until 2027-01-02 the two numbers could only be
 * read with a request made by hand. The tab shows them, the share without an answer, and
 * says that the questions themselves are not stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { describeSupportCounts, parseSupportCounts } from "@/lib/supportCounts";
import SupportBotCounts from "@/components/admin/SupportBotCounts";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: api }));

describe("what the numbers say", () => {
  it("gives both numbers with thousands separators and the share as a whole percentage", () => {
    expect(describeSupportCounts({ asked: 12480, unanswered: 2371, since: "2027-01-07" })).toMatchObject({
      empty: false, asked: "12,480", unanswered: "2,371", share: "19%", highShare: false,
    });
  });

  it("rounds the share to the nearest whole percentage", () => {
    expect(describeSupportCounts({ asked: 120, unanswered: 14, since: "2027-01-07" }).share).toBe("12%");
  });

  it("leaves the share out below 20 questions, however high it is", () => {
    expect(describeSupportCounts({ asked: 3, unanswered: 1, since: "2027-01-07" })).toMatchObject({ share: null, highShare: false });
    expect(describeSupportCounts({ asked: 19, unanswered: 19, since: "2027-01-07" })).toMatchObject({ share: null, highShare: false });
  });

  it("shows the share from exactly 20 questions", () => {
    expect(describeSupportCounts({ asked: 20, unanswered: 1, since: "2027-01-07" }).share).toBe("5%");
  });

  it("calls the share high from 25%", () => {
    expect(describeSupportCounts({ asked: 40, unanswered: 22, since: "2027-01-07" })).toMatchObject({ share: "55%", highShare: true });
    expect(describeSupportCounts({ asked: 20, unanswered: 5, since: "2027-01-07" }).highShare).toBe(true);
    expect(describeSupportCounts({ asked: 100, unanswered: 24, since: "2027-01-07" }).highShare).toBe(false);
  });

  it("writes the day counting began in words", () => {
    expect(describeSupportCounts({ asked: 1, unanswered: 0, since: "2027-01-07" }).since).toBe("7 January 2027");
    expect(describeSupportCounts({ asked: 1, unanswered: 0, since: "2027-12-31" }).since).toBe("31 December 2027");
  });

  it("gives no start day when the stored one is not a date", () => {
    expect(describeSupportCounts({ asked: 1, unanswered: 0, since: "soon" }).since).toBeNull();
    expect(describeSupportCounts({ asked: 1, unanswered: 0, since: "2027-13-40" }).since).toBeNull();
  });

  it("is empty while nothing was counted", () => {
    expect(describeSupportCounts({ asked: 0, unanswered: 0, since: null })).toMatchObject({ empty: true, share: null, highShare: false, since: null });
  });
});

describe("what the server sent", () => {
  it("takes the two counts and the start day", () => {
    expect(parseSupportCounts({ asked: 120, unanswered: 14, since: "2027-01-07" })).toEqual({ asked: 120, unanswered: 14, since: "2027-01-07" });
    expect(parseSupportCounts({ asked: 0, unanswered: 0, since: null })).toEqual({ asked: 0, unanswered: 0, since: null });
  });

  it("refuses anything that is not two whole numbers of zero or more", () => {
    for (const bad of [null, undefined, "120", [], {}, { asked: 120 }, { asked: -1, unanswered: 0 }, { asked: 1.5, unanswered: 0 },
      { asked: "120", unanswered: 14 }, { asked: 120, unanswered: Number.NaN }]) {
      expect(parseSupportCounts(bad)).toBeNull();
    }
  });

  it("never reports more questions without an answer than were asked", () => {
    expect(parseSupportCounts({ asked: 5, unanswered: 9, since: null })).toEqual({ asked: 5, unanswered: 5, since: null });
  });

  it("drops a start day that is not text", () => {
    expect(parseSupportCounts({ asked: 5, unanswered: 1, since: 20270107 })).toEqual({ asked: 5, unanswered: 1, since: null });
  });
});

describe("the SupportBot tab", () => {
  let root: Root;
  let host: HTMLDivElement;
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
  const mount = async () => { await act(async () => root.render(React.createElement(SupportBotCounts))); await settle(); };
  const text = () => host.textContent ?? "";
  const answer = (body: unknown) => api.mockImplementation(async () => Response.json(body));

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    api.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("asks the server for the counts and shows them with the day counting began", async () => {
    answer({ asked: 120, unanswered: 14, since: "2027-01-07" });
    await mount();
    expect(api).toHaveBeenCalledWith("GET", "/api/admin/support/question-counts");
    expect(text()).toContain("Questions asked120");
    expect(text()).toContain("Without an answer14");
    expect(text()).toContain("Share without an answer12%");
    expect(text()).toContain("Counting since 7 January 2027");
    expect(text()).not.toContain("Many questions go unanswered");
  });

  it("says in every loaded state that the questions themselves are not stored", async () => {
    answer({ asked: 120, unanswered: 14, since: "2027-01-07" });
    await mount();
    expect(text()).toContain("The questions themselves, and who asked them, are not stored.");
  });

  it("adds one warn-toned note when the share is high", async () => {
    answer({ asked: 40, unanswered: 22, since: "2027-01-07" });
    await mount();
    expect(host.querySelector('[role="note"]')?.textContent).toContain("Many questions go unanswered.");
    expect(text()).toContain("55%");
  });

  it("says when the share will be shown instead of a percentage while there are few questions", async () => {
    answer({ asked: 3, unanswered: 1, since: "2027-01-07" });
    await mount();
    expect(text()).toContain("Shown from 20 questions");
    expect(text()).not.toContain("%");
    expect(host.querySelector('[role="note"]')).toBeNull();
  });

  it("shows the empty box, without numbers or a start day, when nothing was counted yet", async () => {
    answer({ asked: 0, unanswered: 0, since: null });
    await mount();
    expect(text()).toContain("All quiet here");
    expect(text()).toContain("No questions counted yet");
    expect(text()).not.toContain("Questions asked");
    expect(text()).not.toContain("Counting since");
    expect(text()).toContain("are not stored");
  });

  it("shows Loading while the answer is on its way", async () => {
    api.mockImplementation(() => new Promise(() => {}));
    await mount();
    expect(text()).toContain("Loading…");
    expect(text()).not.toContain("Questions asked");
  });

  it("offers Try again when the numbers cannot be loaded, and loads them on the click", async () => {
    api.mockImplementationOnce(async () => { throw new Error("offline"); });
    await mount();
    expect(text()).toContain("Could not load the numbers");
    expect(text()).toContain("The counting itself is not affected");
    answer({ asked: 120, unanswered: 14, since: "2027-01-07" });
    const again = [...host.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
    await act(async () => again.click());
    await settle();
    expect(api).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Questions asked120");
    expect(text()).not.toContain("Could not load the numbers");
  });

  it("treats an answer it does not understand as not loaded", async () => {
    answer({ asked: "many" });
    await mount();
    expect(text()).toContain("Could not load the numbers");
    expect(text()).not.toContain("Questions asked");
  });
});

describe("the admin panel", () => {
  const admin = readFileSync("client/src/pages/admin.tsx", "utf8");

  it("offers the SupportBot tab to staff with the support permission, after Features", () => {
    expect(admin).toMatch(/\{can\("support"\) && <TabsTrigger value="supportbot"/);
    expect(admin).toMatch(/\{can\("support"\) && <TabsContent value="supportbot">/);
    expect(admin).toContain("<SupportBotCounts />");
    expect(admin.indexOf('TabsTrigger value="supportbot"')).toBeGreaterThan(admin.indexOf('TabsTrigger value="features"'));
    expect(admin.indexOf('TabsTrigger value="supportbot"')).toBeLessThan(admin.indexOf('TabsTrigger value="users"'));
  });
});
