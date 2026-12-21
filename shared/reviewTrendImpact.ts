import {
  evaluateReviewTrend,
  reviewTrendWeeks,
  type TrendEvaluation,
  type TrendSample,
  type TrendThresholds,
} from "./incidentFollowUps";

export function hasTrendAlert(check: TrendEvaluation) {
  return check.slower === true || check.recurringGaps === true;
}

function incomplete(check: TrendEvaluation) {
  return check.slower === null || check.recurringGaps === null;
}

// Each week is simulated only with data available through its own Sunday.
// A recipient gets a single alert even if both reasons apply.
export function compareReviewTrends(
  history: TrendSample[],
  current: TrendThresholds,
  proposed: TrendThresholds
) {
  const start = Math.max(0, history.length - reviewTrendWeeks);
  const weeks = history.slice(start).map(({ weekStart }, index) => {
    const throughWeek = history.slice(0, start + index + 1);
    const before = evaluateReviewTrend(throughWeek, current);
    const after = evaluateReviewTrend(throughWeek, proposed);
    const added = !hasTrendAlert(before) && hasTrendAlert(after);
    const stopped = hasTrendAlert(before) && !hasTrendAlert(after);
    return {
      weekStart,
      before,
      after,
      added,
      stopped,
      missing: incomplete(before) || incomplete(after),
      lostCoverage:
        before.recurringGaps === true && after.recurringGaps !== true,
    };
  });
  return {
    weeks,
    current: weeks.filter((w) => hasTrendAlert(w.before)).length,
    proposed: weeks.filter((w) => hasTrendAlert(w.after)).length,
    added: weeks.filter((w) => w.added).length,
    stopped: weeks.filter((w) => w.stopped).length,
    missing: weeks.filter((w) => w.missing).length,
    lostCoverage: weeks.filter((w) => w.lostCoverage).length,
  };
}
