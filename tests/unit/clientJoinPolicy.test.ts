import { describe, it, expect, vi } from "vitest";
import { buildPolicy, toJoinPolicyForm, parseNumber, describeSaveError } from "@/lib/joinPolicy";
import {
  readPublicJoinPolicy,
  loadJoinPolicy,
  needsJoinStep,
  JOIN_POLICY_RETRY_WAITS_MS,
  JOIN_UNAVAILABLE_MESSAGE,
  usesLocation,
  usesCode,
  hasJoinPass,
  formatRadius,
  joinIntro,
  nearbyHelp,
  tooFarMessage,
  locationProblemMessage,
  isJoinRefused,
} from "@/lib/joinPolicy";

const cafe = (rule: "nearby" | "nearby_or_code") => ({ rule, venueName: "Riverside Café", radiusMeters: 500 });

describe("readPublicJoinPolicy", () => {
  it("passes a well-formed rule through", () => {
    expect(readPublicJoinPolicy({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500, extra: 1 }))
      .toEqual({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500 });
    expect(readPublicJoinPolicy({ rule: "open", venueName: null, radiusMeters: null })?.rule).toBe("open");
  });
  it("answers null, never a made-up rule, for anything that is not a rule", () => {
    for (const bad of [null, undefined, "open", {}, { rule: "both" }, { rule: 1 }]) {
      expect(readPublicJoinPolicy(bad)).toBeNull();
    }
  });
  it("answers null when a nearby rule arrives without its venue", () => {
    expect(readPublicJoinPolicy({ rule: "nearby", venueName: null, radiusMeters: null })).toBeNull();
    expect(readPublicJoinPolicy({ rule: "nearby_or_code", venueName: "X", radiusMeters: "500" })).toBeNull();
  });
});

// The rule the page shows comes from GET /api/join/policy. Until 2026-12-29 any
// failed read was turned into the rule "code", so an open server showed
// "invite only" and a code form during every hiccup. A failed read is now
// reported as such; the server alone decides at sign-up.
const reply = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const notJson = (status: number) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError("Unexpected token <"); } }) as Response;
const OPEN = { rule: "open", venueName: null, radiusMeters: null } as const;
const CODE = { rule: "code", venueName: null, radiusMeters: null } as const;
const noWait = async () => {};
const asFetch = (fn: unknown) => fn as typeof fetch;

describe("loadJoinPolicy", () => {
  it("returns the server's rule from the first good reply, asking for a fresh one", async () => {
    const fetchFn = vi.fn<(...args: unknown[]) => Promise<Response>>(async () => reply(200, OPEN));
    expect(await loadJoinPolicy({ fetchFn: asFetch(fetchFn), wait: noWait })).toEqual({ ok: true, policy: OPEN });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe("/api/join/policy");
    expect(fetchFn.mock.calls[0][1]).toMatchObject({ cache: "no-store", credentials: "include" });
  });

  it("tries three times, waiting in between, and takes the first good reply", async () => {
    const waits: number[] = [];
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(reply(503, { message: "busy" }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(reply(200, CODE));
    const result = await loadJoinPolicy({ fetchFn: asFetch(fetchFn), wait: async (ms) => { waits.push(ms); } });
    expect(result).toEqual({ ok: true, policy: CODE });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([...JOIN_POLICY_RETRY_WAITS_MS]);
  });

  it.each([
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a 429", async () => reply(429, { message: "Too many requests" })],
    ["a 503", async () => reply(503, { code: "SIGNUP_BUSY" })],
    ["a 500", async () => reply(500, { message: "Failed to load" })],
    ["a page instead of JSON", async () => notJson(200)],
    ["JSON that is not a rule", async () => reply(200, { rule: "both" })],
  ])("reports %s as unavailable, never as an invitation rule", async (_name, answer) => {
    const fetchFn = vi.fn(answer);
    expect(await loadJoinPolicy({ fetchFn: asFetch(fetchFn), wait: noWait })).toEqual({ ok: false });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("gives up on a reply that never comes", async () => {
    const fetchFn = vi.fn((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }));
    expect(await loadJoinPolicy({ fetchFn: asFetch(fetchFn), wait: noWait, timeoutMs: 5 })).toEqual({ ok: false });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("gives up on a reply whose body never finishes", async () => {
    const fetchFn = vi.fn(async (_url: unknown, init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: () => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    }) as Response);
    expect(await loadJoinPolicy({ fetchFn: asFetch(fetchFn), wait: noWait, timeoutMs: 5 })).toEqual({ ok: false });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("uses the browser's own fetch when none is handed in", async () => {
    // Every other test hands a fetch in. Without this one, a broken default
    // would show every visitor "couldn't load" while the tests stayed green.
    const browserFetch = vi.fn<(...args: unknown[]) => Promise<Response>>(async () => reply(200, OPEN));
    vi.stubGlobal("fetch", browserFetch);
    try {
      expect(await loadJoinPolicy()).toEqual({ ok: true, policy: OPEN });
      expect(browserFetch).toHaveBeenCalledTimes(1);
      expect(browserFetch.mock.calls[0][0]).toBe("/api/join/policy");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("makes a single try when asked to", async () => {
    const fetchFn = vi.fn(async () => reply(503, {}));
    expect(await loadJoinPolicy({ fetchFn: asFetch(fetchFn), wait: noWait, tries: 1 })).toEqual({ ok: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("needsJoinStep (after the landing page)", () => {
  it("is true only when the rule was read, is not open, and there is no pass", () => {
    expect(needsJoinStep({ ok: true, policy: CODE }, null)).toBe(true);
    expect(needsJoinStep({ ok: true, policy: CODE }, { inviteCode: "ABCD1234" })).toBe(false);
    expect(needsJoinStep({ ok: true, policy: OPEN }, null)).toBe(false);
  });
  it("is false when the rule could not be read: the server decides at sign-up", () => {
    expect(needsJoinStep({ ok: false }, null)).toBe(false);
  });
});

describe("the words shown when the rule cannot be read", () => {
  it("say what happened and what to do, and do not mention invitations", () => {
    expect(JOIN_UNAVAILABLE_MESSAGE).toBe("We couldn't load the sign-up page. Check your connection and try again.");
    expect(JOIN_UNAVAILABLE_MESSAGE).not.toMatch(/invit|code/i);
  });
});

describe("rule helpers", () => {
  it("classify rules", () => {
    expect((["open", "code", "nearby", "nearby_or_code"] as const).filter(usesLocation)).toEqual(["nearby", "nearby_or_code"]);
    expect((["open", "code", "nearby", "nearby_or_code"] as const).filter(usesCode)).toEqual(["code", "nearby_or_code"]);
  });
  it("hasJoinPass needs a code or BOTH coordinates", () => {
    expect(hasJoinPass(null)).toBe(false);
    expect(hasJoinPass({})).toBe(false);
    expect(hasJoinPass({ inviteCode: "" })).toBe(false);
    expect(hasJoinPass({ inviteCode: "ABCD1234" })).toBe(true);
    expect(hasJoinPass({ joinLatitude: 23.8 })).toBe(false);
    expect(hasJoinPass({ joinLatitude: 0, joinLongitude: 0 })).toBe(true);
  });
});

describe("formatRadius", () => {
  it("uses metres below 1 km and one-decimal kilometres from 1 km", () => {
    expect(formatRadius(200)).toBe("200 m");
    expect(formatRadius(999)).toBe("999 m");
    expect(formatRadius(1000)).toBe("1.0 km");
    expect(formatRadius(2500)).toBe("2.5 km");
    expect(formatRadius(100000)).toBe("100.0 km");
  });
});

describe("copy", () => {
  it("joinIntro per rule", () => {
    expect(joinIntro({ rule: "code", venueName: null, radiusMeters: null }))
      .toBe("CoffeeShop is invite-only during the beta. Enter the code you were given to continue.");
    expect(joinIntro(cafe("nearby")))
      .toBe("This server is for people at Riverside Café. If you are there now, you can join straight away.");
    expect(joinIntro(cafe("nearby_or_code")))
      .toBe("This server is for people at Riverside Café. If you are there now, you can join straight away. Otherwise you need an invitation code.");
  });
  it("nearbyHelp names the distance and the venue", () => {
    expect(nearbyHelp(cafe("nearby")))
      .toBe("We check once that you are within 500 m of Riverside Café. Your browser will ask for permission. Your exact position is not kept.");
  });
  it("tooFarMessage mentions a code only when a code can be used", () => {
    expect(tooFarMessage(cafe("nearby_or_code")))
      .toBe("You need to be within 500 m of Riverside Café to join without a code. Try again when you are there.");
    expect(tooFarMessage(cafe("nearby")))
      .toBe("You need to be within 500 m of Riverside Café to join. Try again when you are there.");
  });
  it("locationProblemMessage per problem and rule", () => {
    expect(locationProblemMessage("denied", cafe("nearby_or_code")))
      .toBe("We need your location once to check you're nearby. Allow it in your browser, or enter a code.");
    expect(locationProblemMessage("denied", cafe("nearby")))
      .toBe("We need your location once to check you're nearby. Allow it in your browser and try again.");
    expect(locationProblemMessage("unavailable", cafe("nearby"))).toBe("Couldn't get your location. Step outside or try again.");
    expect(locationProblemMessage("rate_limited", cafe("nearby"))).toBe("Too many attempts. Wait a minute and try again.");
    expect(locationProblemMessage("network", cafe("nearby"))).toBe("Couldn't check your location. Please try again.");
  });
});

describe("isJoinRefused", () => {
  it("recognises the three server refusals as apiRequest reports them", () => {
    expect(isJoinRefused("403: A valid invite code is required.")).toBe(true);
    expect(isJoinRefused("403: You need to be near the venue to join this server.")).toBe(true);
    expect(isJoinRefused("403: You need to be near the venue or have a valid invite code to join this server.")).toBe(true);
  });
  it("ignores everything else", () => {
    expect(isJoinRefused("409: Username already taken")).toBe(false);
    expect(isJoinRefused("403: Forbidden")).toBe(false);
    expect(isJoinRefused("500: A valid invite code is required.")).toBe(false);
    expect(isJoinRefused(undefined)).toBe(false);
  });
});

describe("buildPolicy (admin form → request body)", () => {
  const filled = { rule: "nearby" as const, venueName: " Riverside Café ", latitude: "23.81030", longitude: "90.41250", radiusMeters: "500" };

  it("builds a trimmed, numeric policy", () => {
    expect(buildPolicy(filled)).toEqual({
      ok: true,
      policy: { rule: "nearby", venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 },
    });
  });
  it("does not require a venue for open or code", () => {
    const r = buildPolicy({ rule: "code", venueName: "", latitude: "", longitude: "", radiusMeters: "" });
    expect(r).toEqual({ ok: true, policy: { rule: "code", venueName: null, latitude: null, longitude: null, radiusMeters: null } });
  });
  it("explains the first missing or out-of-range venue field", () => {
    expect(buildPolicy({ ...filled, venueName: "  " })).toEqual({ ok: false, message: "Enter the name newcomers will see." });
    expect(buildPolicy({ ...filled, latitude: "abc" })).toEqual({ ok: false, message: "Enter a latitude between -90 and 90." });
    expect(buildPolicy({ ...filled, longitude: "181" })).toEqual({ ok: false, message: "Enter a longitude between -180 and 180." });
    for (const radiusMeters of ["", "199", "100001", "500.5"]) {
      expect(buildPolicy({ ...filled, radiusMeters })).toEqual({ ok: false, message: "Enter a whole number of metres between 200 and 100000." });
    }
  });
  it("toJoinPolicyForm turns a stored policy into editable strings", () => {
    expect(toJoinPolicyForm({ rule: "nearby", venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 }))
      .toEqual({ rule: "nearby", venueName: "Riverside Café", latitude: "23.8103", longitude: "90.4125", radiusMeters: "500" });
    expect(toJoinPolicyForm({ rule: "open", venueName: null, latitude: null, longitude: null, radiusMeters: null }))
      .toEqual({ rule: "open", venueName: "", latitude: "", longitude: "", radiusMeters: "" });
  });
});

describe("describeSaveError", () => {
  it("quotes the server's message on a 400", () => {
    expect(describeSaveError("400: Venue name is required")).toBe("The server did not accept this rule: Venue name is required");
  });
  it("falls back to the generic 400 text when the message is empty", () => {
    const generic = "The server did not accept this rule. Check the venue fields and try again.";
    expect(describeSaveError("400: ")).toBe(generic);
    expect(describeSaveError("400:")).toBe(generic);
    expect(describeSaveError("400")).toBe(generic);
  });
  it("treats a bare 401 or 403 status as an expired session (apiRequest rewrites the usual ones — see below)", () => {
    const m = "Your admin session has expired. Reload the page, sign in again and retry.";
    expect(describeSaveError("401: Unauthorized")).toBe(m);
    expect(describeSaveError("403: Forbidden")).toBe(m);
  });
  it("explains a rate limit", () => {
    expect(describeSaveError("429: Too many requests")).toBe("Too many changes in a short time. Wait a minute and try again.");
  });
  it("uses the connection message for 5xx, network errors and undefined", () => {
    const m = "Could not save the joining rule. Check your connection and try again.";
    expect(describeSaveError("500: Internal error")).toBe(m);
    expect(describeSaveError("Failed to fetch")).toBe(m);
    expect(describeSaveError(undefined)).toBe(m);
  });
});

describe("parseNumber", () => {
  it("rejects partly numeric input", () => {
    expect(parseNumber("12abc")).toBeNull();
    expect(parseNumber("23,81")).toBeNull();
  });
});

describe("buildPolicy boundaries under nearby", () => {
  const filled = { rule: "nearby" as const, venueName: "Cafe", latitude: "23.8", longitude: "90.4", radiusMeters: "500" };
  it("limits the venue name to 60 characters", () => {
    expect(buildPolicy({ ...filled, venueName: "a".repeat(61) })).toEqual({ ok: false, message: "The name can be at most 60 characters." });
    expect(buildPolicy({ ...filled, venueName: "a".repeat(60) }).ok).toBe(true);
  });
  it("accepts radius 200 and 100000, rejects 199 and 100001", () => {
    expect(buildPolicy({ ...filled, radiusMeters: "200" }).ok).toBe(true);
    expect(buildPolicy({ ...filled, radiusMeters: "100000" }).ok).toBe(true);
    expect(buildPolicy({ ...filled, radiusMeters: "199" }).ok).toBe(false);
    expect(buildPolicy({ ...filled, radiusMeters: "100001" }).ok).toBe(false);
  });
  it("rejects latitude 91", () => {
    expect(buildPolicy({ ...filled, latitude: "91" })).toEqual({ ok: false, message: "Enter a latitude between -90 and 90." });
  });
});

// ── Review follow-ups ────────────────────────────────────────────────────────
import { joinPolicySchema, JOIN_RADIUS_MIN_M, JOIN_RADIUS_MAX_M } from "@shared/schema";
import type { JoinPolicyForm } from "@/lib/joinPolicy";

const validForm = (over: Partial<JoinPolicyForm> = {}): JoinPolicyForm => ({
  rule: "nearby", venueName: "Riverside Café", latitude: "23.8", longitude: "90.4", radiusMeters: "500", ...over,
});

describe("buildPolicy: hidden venue fields under code/open", () => {
  const cases: [Partial<JoinPolicyForm>, string][] = [
    [{ rule: "code", radiusMeters: "150" }, "radiusMeters"],
    [{ rule: "open", latitude: "95" }, "latitude"],
    [{ rule: "code", radiusMeters: "500.5" }, "radiusMeters"],
    [{ rule: "open", venueName: "x".repeat(61) }, "venueName"],
  ];
  it.each(cases)("nulls the bad field and passes the server schema: %j", (over, field) => {
    const r = buildPolicy(validForm(over));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.policy as Record<string, unknown>)[field]).toBeNull();
    expect(joinPolicySchema.safeParse(r.policy).success).toBe(true);
  });
  it("keeps fully valid venue fields under code", () => {
    const r = buildPolicy(validForm({ rule: "code" }));
    expect(r).toEqual({ ok: true, policy: { rule: "code", venueName: "Riverside Café", latitude: 23.8, longitude: 90.4, radiusMeters: 500 } });
  });
  it("whatever ok:true returns passes the schema (rule x forms matrix)", () => {
    const forms: Partial<JoinPolicyForm>[] = [
      {}, { venueName: "" }, { latitude: "" }, { latitude: "95" }, { longitude: "-181" }, { radiusMeters: "" },
      { radiusMeters: "1" }, { radiusMeters: "500.5" }, { venueName: "x".repeat(61) }, { latitude: "abc" },
    ];
    for (const rule of ["open", "code", "nearby", "nearby_or_code"] as const) {
      for (const f of forms) {
        const r = buildPolicy(validForm({ rule, ...f }));
        if (r.ok) expect(joinPolicySchema.safeParse(r.policy).success).toBe(true);
      }
    }
  });
});

describe("buildPolicy: radius bounds match the shared schema", () => {
  it("accepts MIN and MAX, rejects either side", () => {
    expect(buildPolicy(validForm({ radiusMeters: String(JOIN_RADIUS_MIN_M) })).ok).toBe(true);
    expect(buildPolicy(validForm({ radiusMeters: String(JOIN_RADIUS_MAX_M) })).ok).toBe(true);
    expect(buildPolicy(validForm({ radiusMeters: String(JOIN_RADIUS_MIN_M - 1) })).ok).toBe(false);
    expect(buildPolicy(validForm({ radiusMeters: String(JOIN_RADIUS_MAX_M + 1) })).ok).toBe(false);
  });
});

describe("describeSaveError: expired session", () => {
  const expired = "Your admin session has expired. Reload the page, sign in again and retry.";
  it("recognises the strings apiRequest really throws", () => {
    expect(describeSaveError("Session expired. Please log in again.")).toBe(expired);
    expect(describeSaveError("Failed to post: Your session may have expired. Please refresh the page and try again.")).toBe(expired);
    expect(describeSaveError("403: Forbidden")).toBe(expired);
  });
});
