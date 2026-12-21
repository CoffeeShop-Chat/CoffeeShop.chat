import type {
  TrendEvaluation,
  TrendSample,
  TrendThresholds,
} from "@shared/incidentFollowUps";
import { compareReviewTrends, hasTrendAlert } from "@shared/reviewTrendImpact";

const weekDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const pluralWeeks = (n: number) => n + (n === 1 ? " week" : " weeks");

function SignalCell({ check }: { check: TrendEvaluation }) {
  const missingBoth = check.slower === null && check.recurringGaps === null;
  return (
    <td className="px-1 py-2">
      {check.slower && <div>Slowdown</div>}
      {check.recurringGaps && <div>Coverage gaps</div>}
      {check.slower === false && check.recurringGaps === false && "No alert"}
      {missingBoth ? (
        <span className="text-muted-foreground">Insufficient data</span>
      ) : (
        <>
          {check.slower === null && (
            <div className="text-muted-foreground">Limited wait data</div>
          )}
          {check.recurringGaps === null && (
            <div className="text-muted-foreground">Limited coverage data</div>
          )}
        </>
      )}
    </td>
  );
}

export function ReviewTrendImpact({
  history,
  current,
  proposed,
}: {
  history: TrendSample[];
  current: TrendThresholds;
  proposed: TrendThresholds;
}) {
  const impact = compareReviewTrends(history, current, proposed);
  const latest = impact.weeks.at(-1);
  if (!latest)
    return <p>Load the weekly report to preview these thresholds.</p>;
  const signal = latest.after;
  return (
    <section
      aria-label="Weekly alert impact"
      className="space-y-3 rounded-md bg-muted p-3 text-sm"
    >
      <div role="status" className="space-y-2">
        <div>
          <h5 className="font-semibold">
            Alert impact · Last {pluralWeeks(impact.weeks.length)}
          </h5>
          <p className="text-xs text-muted-foreground">
            Each week counts once, even if both rules trigger. This is a
            simulation of the saved and proposed settings.
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-2">
          {(["current", "proposed"] as const).map((key) => (
            <div key={key} className="rounded-md bg-background px-3 py-2">
              <dt className="text-xs text-muted-foreground">
                {key === "current" ? "Current" : "Proposed"}
              </dt>
              <dd className="font-semibold tabular-nums">
                {impact.weeks.some((week) => {
                  const result = key === "current" ? week.before : week.after;
                  return (
                    result.slower !== null || result.recurringGaps !== null
                  );
                })
                  ? `${impact[key]} ${impact[key] === 1 ? "alert" : "alerts"}`
                  : "Insufficient data"}
              </dd>
            </div>
          ))}
        </dl>
        <p>
          {impact.added} added · {impact.stopped} stopped
        </p>
        {impact.lostCoverage > 0 && (
          <p className="border-l-2 border-orange-600 pl-2 font-medium">
            The proposed settings would no longer flag recurring coverage gaps
            in {pluralWeeks(impact.lostCoverage)}.
          </p>
        )}
        {impact.missing > 0 && (
          <p className="text-xs text-muted-foreground">
            Insufficient data for at least one rule in{" "}
            {pluralWeeks(impact.missing)}. Only confirmed triggers count.
          </p>
        )}
      </div>
      <details>
        <summary className="cursor-pointer font-medium">
          Compare weekly alerts
        </summary>
        <p className="my-2 text-xs text-muted-foreground">
          Weeks start Monday in UTC. A rule needs enough decisions and a
          positive previous median to compare waits, or tracked wait time in
          every required week to assess coverage.
        </p>
        <table className="w-full table-fixed text-left text-xs">
          <caption className="sr-only">
            Weekly alert reasons under current and proposed thresholds
          </caption>
          <thead>
            <tr>
              <th scope="col" className="w-[27%] py-1">
                Week of
              </th>
              <th scope="col" className="px-1">
                Current
              </th>
              <th scope="col" className="px-1">
                Proposed
              </th>
            </tr>
          </thead>
          <tbody>
            {[...impact.weeks].reverse().map((week) => (
              <tr key={week.weekStart} className="border-t align-top">
                <th scope="row" className="py-2 font-normal">
                  <time dateTime={week.weekStart} title={week.weekStart}>
                    {weekDate.format(new Date(week.weekStart))}
                  </time>
                  {week.added && <div className="font-semibold">Added</div>}
                  {week.stopped && <div className="font-semibold">Stopped</div>}
                  {week.lostCoverage && (
                    <div className="font-semibold">Gap warning removed</div>
                  )}
                </th>
                <SignalCell check={week.before} />
                <SignalCell check={week.after} />
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <div className="border-t pt-2 text-xs">
        <p className="font-medium">Preview · Week of {latest.weekStart} UTC</p>
        {signal.slower && <p>Slower decisions would trigger an alert.</p>}
        {signal.recurringGaps && (
          <p>Recurring coverage gaps would trigger an alert.</p>
        )}
        {!hasTrendAlert(signal) && (
          <p>
            {signal.slower === null || signal.recurringGaps === null
              ? "No alert would trigger with the available data."
              : "No alert would trigger for this week."}
          </p>
        )}
      </div>
    </section>
  );
}
