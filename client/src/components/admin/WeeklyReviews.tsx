import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  reviewPageSize,
  type WeeklyReview,
  type WeeklyReviewMetric,
  type WeeklyReviewPage,
} from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { HistoryPage } from "./FollowUpReviews";
import { weeklyDuration } from "./reviewTime";

const path = "/api/admin/lockdown/follow-ups";
export const weeklyLabels = {
  decisions: "Decisions",
  blocked: "Blocked reviews",
  waits: "All waits",
};

function Attempt({ item }: { item: WeeklyReview }) {
  const [history, setHistory] = useState(false);
  const total =
    item.blockedSeconds + item.coveredSeconds + item.untrackedSeconds;
  return (
    <li className="space-y-1 break-words py-3">
      <p className="font-medium">{item.action}</p>
      <p className="text-xs text-muted-foreground">
        Submission {item.submissionNumber} ·{" "}
        <time dateTime={item.submittedAt}>
          {new Date(item.submittedAt).toLocaleString(undefined, {
            timeZone: "UTC",
            dateStyle: "medium",
            timeStyle: "short",
          })}{" "}
          UTC
        </time>
      </p>
      <p className="font-medium">
        {item.decisionSeconds === null
          ? "Still waiting at week’s end"
          : (item.decision === "approve"
              ? "Approved after "
              : "Changes requested after ") +
            weeklyDuration(item.decisionSeconds)}
      </p>
      <p className="text-xs">
        Wait during this week · {weeklyDuration(total)}
        <br />
        Blocked {weeklyDuration(item.blockedSeconds)} · Covered{" "}
        {weeklyDuration(item.coveredSeconds)}
        {item.untrackedSeconds > 0 &&
          " · Untracked " + weeklyDuration(item.untrackedSeconds)}
      </p>
      <Button
        size="sm"
        variant="outline"
        aria-expanded={history}
        onClick={() => setHistory(!history)}
      >
        {history ? "Hide review history" : "View review history"}
      </Button>
      {history && (
        <section
          aria-label="Review history"
          className="space-y-2 rounded-md bg-background p-2"
        >
          <HistoryPage
            task={{ id: item.taskId, revision: item.revision }}
            path={path}
            selected={item}
          />
        </section>
      )}
    </li>
  );
}

export function WeeklyReviews({
  weekStart,
  metric,
  close,
}: {
  weekStart: string;
  metric: WeeklyReviewMetric;
  close: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [offset]);
  const { data, error, isFetching, refetch } = useQuery<WeeklyReviewPage>({
    queryKey: [path, "weekly-reviews", weekStart, metric, offset],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        weekStart,
        metric,
        offset: String(offset),
      });
      return (
        await apiRequest(
          "GET",
          path + "/weekly-reviews?" + params,
          undefined,
          signal
        )
      ).json();
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return (
    <section
      aria-label="Weekly reviews"
      className="space-y-2 rounded-md bg-muted p-3 text-sm"
    >
      <h5 ref={heading} tabIndex={-1} className="font-semibold">
        {weeklyLabels[metric]} ·{" "}
        <span className="inline-block">Week of {weekStart} UTC</span>
      </h5>
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          variant="outline"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          Refresh weekly list
        </Button>
        <Button size="sm" variant="ghost" onClick={close}>
          Close list
        </Button>
      </div>
      {error ? (
        <p role="alert">
          {error.message.startsWith("400:")
            ? "This week is outside the report. Refresh metrics to update the chart."
            : "Unable to load weekly reviews. Refresh the weekly list to retry."}
        </p>
      ) : !data ? (
        <p role="status">Loading weekly reviews…</p>
      ) : (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {metric === "decisions"
              ? "Longest time to decision first"
              : metric === "blocked"
              ? "Longest blocked time first"
              : "Longest weekly wait first"}{" "}
            · Page {1 + offset / reviewPageSize}
          </p>
          {!data.items.length && <p>No matching reviews on this page.</p>}
          <ul className="divide-y">
            {data.items.map((item) => (
              <Attempt key={item.id + item.revision} item={item} />
            ))}
          </ul>
          {(offset > 0 || data.more) && (
            <div className="flex flex-wrap gap-1">
              {offset > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setOffset(offset - reviewPageSize)}
                >
                  Previous reviews
                </Button>
              )}
              {data.more && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setOffset(offset + reviewPageSize)}
                >
                  More reviews
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
