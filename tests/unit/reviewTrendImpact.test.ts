import { describe, expect, it } from "vitest";
import {
  reviewTrendAlert,
  trendThresholds,
  type ReviewWeek,
} from "../../shared/incidentFollowUps";
import {
  compareReviewTrends,
  hasTrendAlert,
} from "../../shared/reviewTrendImpact";

const samples = (): ReviewWeek[] =>
  Array.from({ length: 15 }, (_, i) => ({
    weekStart: new Date(Date.UTC(2026, 0, 5 + i * 7))
      .toISOString()
      .slice(0, 10),
    decisions: 3,
    medianSeconds: 3600,
    coveredSeconds: 80,
    blockedSeconds: 20,
    untrackedSeconds: 0,
    blockedShare: 0.2,
  }));

describe("weekly threshold impact", () => {
  it("uses the prior seven weeks solely as context for the first eight-week rule", () => {
    const weeks = samples();
    const proposed = {
      ...trendThresholds,
      coverageWeeks: 8,
      blockedPercent: 20,
    };
    const compare = () => compareReviewTrends(weeks, trendThresholds, proposed);
    expect(compare()).toMatchObject({ current: 8, proposed: 8, missing: 0 });
    weeks[0].blockedShare = 0.19;
    const result = compare();
    expect(result).toMatchObject({
      current: 8,
      proposed: 7,
      stopped: 1,
      lostCoverage: 1,
      missing: 0,
    });
    expect(result.weeks.map((w) => w.weekStart)).toEqual(
      weeks.slice(7).map((w) => w.weekStart)
    );
    expect(result.weeks[0]).toMatchObject({
      lostCoverage: true,
      stopped: true,
    });
    weeks[0].blockedShare = null;
    expect(compare()).toMatchObject({ proposed: 7, missing: 1 });
    weeks.splice(1, 1);
    expect(compare()).toMatchObject({ proposed: 6, missing: 2 });
  });
  it("identifies different weeks despite identical totals", () => {
    const weeks = samples();
    for (const week of weeks) week.blockedShare = 0;
    weeks[7].blockedShare = weeks[8].blockedShare = 0.1;
    weeks[12].medianSeconds = 5400;
    const result = compareReviewTrends(weeks, trendThresholds, {
      ...trendThresholds,
      increaseHours: 0,
      blockedPercent: 25,
    });
    expect(result).toMatchObject({
      current: 1,
      proposed: 1,
      added: 1,
      stopped: 1,
      lostCoverage: 1,
      missing: 0,
    });
    expect(result.weeks[1].stopped).toBe(true);
    expect(result.weeks[5].added).toBe(true);
  });
  it("counts both reasons once and reports the lost warning if the slowdown remains", () => {
    const weeks = samples();
    weeks[14].medianSeconds = 7200;
    const proposed = { ...trendThresholds, blockedPercent: 21 };
    const result = compareReviewTrends(weeks, trendThresholds, proposed);
    expect(result).toMatchObject({
      current: 8,
      proposed: 1,
      stopped: 7,
      lostCoverage: 8,
    });
    expect(result.weeks[7]).toMatchObject({
      before: { slower: true, recurringGaps: true },
      after: { slower: true, recurringGaps: false },
      lostCoverage: true,
      stopped: false,
    });
    result.weeks.forEach((week, index) => {
      const throughWeek = weeks.slice(index, index + 8);
      expect(hasTrendAlert(week.before)).toBe(!!reviewTrendAlert(throughWeek));
      expect(hasTrendAlert(week.after)).toBe(
        !!reviewTrendAlert(throughWeek, proposed)
      );
    });
  });
  it("distinguishes weeks without enough data from confirmed non-triggers", () => {
    const weeks = samples().slice(-3);
    weeks[0].blockedShare = null;
    weeks[0].decisions = 1;
    weeks[2].blockedShare = 0;
    const result = compareReviewTrends(weeks, trendThresholds, trendThresholds);
    expect(result).toMatchObject({
      current: 0,
      proposed: 0,
      added: 0,
      stopped: 0,
      missing: 2,
      lostCoverage: 0,
    });
    expect(result.weeks[1].after).toEqual({
      slower: null,
      recurringGaps: null,
    });
    expect(result.weeks[2].after).toEqual({
      slower: false,
      recurringGaps: false,
    });
  });
});
