import { Fragment, useRef, useState, type ReactNode } from "react";
import { WeeklyReviews, weeklyLabels } from "./WeeklyReviews";
import type { ReviewWeek, WeeklyReviewMetric } from "@shared/incidentFollowUps";
import { weeklyDuration as wait } from "./reviewTime";

const weekLabel = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function percentage(share: number) {
  if (share > 0 && share < 0.01) return "<1%";
  if (share > 0.99 && share < 1) return ">99%";
  return Math.round(share * 100) + "%";
}

function MedianChange({ weeks }: { weeks: ReviewWeek[] }) {
  const latest = weeks.at(-1)?.medianSeconds;
  const previous = weeks.at(-2)?.medianSeconds;
  if (latest == null || previous == null)
    return (
      <p>
        Comparing median waits requires decisions in both of the last two weeks.
      </p>
    );
  const delta = latest - previous;
  return (
    <p>
      Last week’s median wait was <strong>{wait(latest)}</strong>
      {delta === 0
        ? ", unchanged from the previous week."
        : ", " +
          wait(Math.abs(delta)) +
          (delta > 0 ? " longer" : " shorter") +
          " than the previous week."}
    </p>
  );
}

function Bar({ share, color }: { share: number; color: string }) {
  return (
    <div
      aria-hidden="true"
      className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
    >
      <div
        className={"h-full rounded-full " + color}
        style={{ width: share * 100 + "%" }}
      />
    </div>
  );
}

export function ReviewTrends({
  weeks,
  expanded = false,
}: {
  weeks: ReviewWeek[];
  expanded?: boolean;
}) {
  const [selection, select] = useState<{
    weekStart: string;
    metric: WeeklyReviewMetric;
  }>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  function openList(
    weekStart: string,
    metric: WeeklyReviewMetric,
    value: ReactNode
  ) {
    const active =
      selection?.weekStart === weekStart && selection.metric === metric;
    return (
      <button
        type="button"
        className="min-h-6 text-left font-semibold underline underline-offset-2 hover:text-primary"
        aria-label={weeklyLabels[metric] + " for week of " + weekStart}
        aria-expanded={active}
        onClick={(event) => {
          trigger.current = event.currentTarget;
          select(active ? undefined : { weekStart, metric });
        }}
      >
        {value}
      </button>
    );
  }
  const tracked = weeks.filter((week) => week.blockedShare !== null);
  const gaps = tracked.filter((week) => (week.blockedShare ?? 0) > 0).length;
  const peak = Math.max(1, ...weeks.map((week) => week.medianSeconds ?? 0));
  const hasData =
    tracked.length > 0 ||
    weeks.some((week) => week.decisions || week.untrackedSeconds);
  return (
    <section
      aria-label="Weekly review trends"
      className="space-y-2 rounded-md border p-3"
    >
      <h4 className="font-semibold">
        Weekly trends · Last {weeks.length} complete weeks
      </h4>
      {!hasData ? (
        <p className="text-muted-foreground">
          No review waits or decisions in these weeks.
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <MedianChange weeks={weeks} />
            {tracked.length ? (
              <p>
                <strong>
                  {gaps} of {tracked.length}
                </strong>{" "}
                tracked {tracked.length === 1 ? "week" : "weeks"} had a gap in
                reviewer coverage.
              </p>
            ) : (
              <p>No reviewer coverage was recorded during these weeks.</p>
            )}
          </div>
          <details
            open={expanded}
            className="space-y-2"
            onToggle={(event) => {
              if (!event.currentTarget.open) select(undefined);
            }}
          >
            <summary className="cursor-pointer font-medium">
              Compare weeks
            </summary>
            <p className="text-xs text-muted-foreground">
              Weeks start Monday at 00:00 UTC, independent of the decision
              filter. Each decision includes its full wait. The blocked share
              measures time without an eligible reviewer out of all tracked wait
              time that week, including pending reviews.
            </p>
            <p className="text-xs">
              Select a date for all waits, a median for decisions, or a
              percentage for blocked reviews.
            </p>
            <table className="w-full table-fixed text-left text-xs tabular-nums">
              <caption className="sr-only">
                Weekly decisions, median wait to decision and blocked share of
                tracked wait time
              </caption>
              <thead>
                <tr className="text-muted-foreground">
                  <th scope="col" className="w-[28%] py-1 font-medium">
                    Week of
                  </th>
                  <th scope="col" className="w-[31%] px-2 py-1 font-medium">
                    Median wait
                  </th>
                  <th scope="col" className="py-1 pl-2 font-medium">
                    Blocked share
                  </th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <Fragment key={week.weekStart}>
                    <tr className="border-t align-top">
                      <th scope="row" className="py-2 font-medium">
                        <time dateTime={week.weekStart}>
                          {week.blockedShare !== null ||
                          week.untrackedSeconds > 0
                            ? openList(
                                week.weekStart,
                                "waits",
                                weekLabel.format(new Date(week.weekStart))
                              )
                            : weekLabel.format(new Date(week.weekStart))}
                        </time>
                        <span className="block font-normal text-muted-foreground">
                          {week.decisions}{" "}
                          {week.decisions === 1 ? "decision" : "decisions"}
                        </span>
                      </th>
                      <td className="px-2 py-2">
                        {week.medianSeconds === null ? (
                          "—"
                        ) : (
                          <>
                            {openList(
                              week.weekStart,
                              "decisions",
                              wait(week.medianSeconds)
                            )}
                            <Bar
                              share={week.medianSeconds / peak}
                              color="bg-teal-700"
                            />
                          </>
                        )}
                      </td>
                      <td className="py-2 pl-2">
                        {week.blockedShare === null &&
                          !week.untrackedSeconds &&
                          "No wait"}
                        {week.blockedShare !== null && (
                          <>
                            {week.blockedShare > 0
                              ? openList(
                                  week.weekStart,
                                  "blocked",
                                  percentage(week.blockedShare)
                                )
                              : "0%"}
                            <Bar
                              share={week.blockedShare}
                              color="bg-orange-600"
                            />
                            <span className="mt-1 block text-muted-foreground">
                              {wait(week.blockedSeconds)} of{" "}
                              {wait(week.blockedSeconds + week.coveredSeconds)}
                            </span>
                          </>
                        )}
                        {week.untrackedSeconds > 0 && (
                          <span className="block text-muted-foreground">
                            {wait(week.untrackedSeconds)} untracked
                          </span>
                        )}
                      </td>
                    </tr>
                    {selection?.weekStart === week.weekStart && (
                      <tr>
                        <td colSpan={3} className="pb-3">
                          <WeeklyReviews
                            key={selection.metric}
                            {...selection}
                            close={() => {
                              select(undefined);
                              trigger.current?.focus();
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}
