import type {
  CoverageHistory,
  CoverageTotals,
} from "@shared/incidentFollowUps";
import { reviewDuration } from "./reviewTime";

const segments = [
  ["blockedSeconds", "Without a reviewer", "bg-orange-600"],
  ["coveredSeconds", "With a reviewer", "bg-teal-700"],
  ["untrackedSeconds", "Untracked", "bg-muted-foreground"],
] as const;

export function CoverageBreakdown({ totals }: { totals: CoverageTotals }) {
  const total =
    totals.coveredSeconds + totals.blockedSeconds + totals.untrackedSeconds;
  return (
    <div className="space-y-2 border-t pt-2 text-xs">
      <div className="flex flex-wrap justify-between gap-x-2 font-semibold">
        <span>Total review wait</span>
        <span>
          {totals.gapCount} recorded {totals.gapCount === 1 ? "gap" : "gaps"}
        </span>
      </div>
      {total > 0 && (
        <div
          aria-hidden="true"
          className="flex h-2 overflow-hidden rounded-full"
        >
          {segments.map(([key, , color]) => (
            <span
              key={key}
              className={color}
              style={{ width: (100 * totals[key]) / total + "%" }}
            />
          ))}
        </div>
      )}
      <dl className="space-y-1">
        {segments.map(([key, label, color]) => (
          <div key={key} className="flex flex-wrap justify-between gap-x-2">
            <dt className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${color}`}
              />
              {label}
            </dt>
            <dd className="font-medium tabular-nums">
              {totals[key] < 60
                ? totals[key] + "s"
                : reviewDuration(totals[key])}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function LocalTime({ at }: { at: string }) {
  return <time dateTime={at}>{new Date(at).toLocaleString()}</time>;
}

export function ReviewCoverageHistory({
  coverage,
}: {
  coverage: CoverageHistory;
}) {
  if (!coverage.trackedFrom)
    return (
      <p className="text-xs text-muted-foreground">
        Coverage was not tracked for this submission. Total wait{" "}
        {reviewDuration(coverage.untrackedSeconds)}.
      </p>
    );
  return (
    <div className="space-y-2">
      <CoverageBreakdown totals={coverage} />
      {coverage.untrackedSeconds > 0 && (
        <p className="text-xs">
          Tracking began <LocalTime at={coverage.trackedFrom} />.
        </p>
      )}
      {coverage.gaps.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">
            Periods without a reviewer
          </summary>
          {coverage.gapCount > coverage.gaps.length && (
            <p>
              Showing the latest {coverage.gaps.length} of {coverage.gapCount}{" "}
              gaps. Totals include all gaps.
            </p>
          )}
          <ol className="divide-y">
            {coverage.gaps.map(({ startedAt, endedAt }, i) => (
              <li className="py-1" key={startedAt + i}>
                <LocalTime at={startedAt} /> to{" "}
                {endedAt ? <LocalTime at={endedAt} /> : <strong>now</strong>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
