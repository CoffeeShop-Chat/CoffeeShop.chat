import { describe, it, expect } from "vitest";
import { buildPolicy, toJoinPolicyForm, parseNumber, describeSaveError } from "@/lib/joinPolicy";
import {
  FAIL_CLOSED_POLICY,
  parsePublicJoinPolicy,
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

describe("parsePublicJoinPolicy", () => {
  it("passes a well-formed policy through", () => {
    expect(parsePublicJoinPolicy({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500, extra: 1 }))
      .toEqual({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500 });
    expect(parsePublicJoinPolicy({ rule: "open", venueName: null, radiusMeters: null }).rule).toBe("open");
  });
  it("fails closed to 'code' on anything unexpected", () => {
    for (const bad of [null, undefined, "open", {}, { rule: "both" }, { rule: 1 }]) {
      expect(parsePublicJoinPolicy(bad)).toEqual(FAIL_CLOSED_POLICY);
    }
    expect(FAIL_CLOSED_POLICY.rule).toBe("code");
  });
  it("fails closed when a nearby rule arrives without its venue", () => {
    expect(parsePublicJoinPolicy({ rule: "nearby", venueName: null, radiusMeters: null })).toEqual(FAIL_CLOSED_POLICY);
    expect(parsePublicJoinPolicy({ rule: "nearby_or_code", venueName: "X", radiusMeters: "500" })).toEqual(FAIL_CLOSED_POLICY);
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
