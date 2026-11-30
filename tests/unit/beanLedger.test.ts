import { describe, it, expect } from "vitest";
import { clampEarn, DAILY_EARN_CAP_CB, EARN_PER_ATTEMPT_CB, EARN_PER_WIN_CB, PRO_PLAN_COST_CB, PRO_PLAN_DAYS } from "../../server/beanLedger";

describe("economy constants", () => {
  it("uses centibeans: 25/attempt, 100/win, 5000 daily cap", () => {
    expect(EARN_PER_ATTEMPT_CB).toBe(25);
    expect(EARN_PER_WIN_CB).toBe(100);
    expect(DAILY_EARN_CAP_CB).toBe(5000);
  });
  it("plan costs and durations", () => {
    expect(PRO_PLAN_COST_CB).toEqual({ day: 1000, month: 30000, year: 360000 });
    expect(PRO_PLAN_DAYS).toEqual({ day: 1, month: 30, year: 365 });
  });
  it("every plan is reachable by earning alone (Beans are never sold)", () => {
    // Earning at the daily cap for the plan's whole duration must at least pay for it,
    // otherwise Pro could not be sustained without a purchase path that no longer exists.
    for (const plan of ["day", "month", "year"] as const) {
      expect(PRO_PLAN_COST_CB[plan]).toBeLessThanOrEqual(DAILY_EARN_CAP_CB * PRO_PLAN_DAYS[plan]);
    }
  });
});

describe("clampEarn", () => {
  it("returns raw when under the cap", () => {
    expect(clampEarn(200, 0)).toBe(200);
  });
  it("clamps to the remaining cap room", () => {
    expect(clampEarn(200, 4900)).toBe(100);
  });
  it("returns 0 when the cap is already met or raw is 0", () => {
    expect(clampEarn(200, 5000)).toBe(0);
    expect(clampEarn(200, 6000)).toBe(0);
    expect(clampEarn(0, 0)).toBe(0);
  });
});
