/**
 * What the web app tells Google Analytics about a person: the country and the
 * account type, nothing else. The Privacy Policy promises "aggregate,
 * anonymised usage measurement (e.g. which features are used, approximate
 * region)"; age range, gender and interests used to be sent too (found when
 * GA4 was restored, 2026-12-22).
 */
import { describe, it, expect } from "vitest";
import { analyticsUserProperties } from "@/lib/analytics";

describe("analyticsUserProperties", () => {
  it("sends the country and account type only", () => {
    const props = analyticsUserProperties({
      id: "u1", country: "Bangladesh", city: "Dhaka", latitude: 23.8, longitude: 90.4,
      ageRange: "25-34", gender: "Woman", interests: ["Music", "Travel"], username: "KindFox92",
    } as any);
    expect(props).toEqual({ location: "Bangladesh", user_type: "anonymous" });
  });
  it("leaves the country out when unknown", () => {
    expect(analyticsUserProperties({ country: null } as any)).toEqual({ location: undefined, user_type: "anonymous" });
  });
});
