import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  longReviewHours,
  turnaroundPeriods,
  type ReviewPeriod,
  type ReviewQueue,
  type ReviewTurnaround,
  type TrendSettings,
} from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import IncidentFollowUps from "./IncidentFollowUps";
import { reviewDuration } from "./reviewTime";
import { CoverageBreakdown } from "./ReviewerCoverage";
import { ReviewTrends } from "./ReviewTrends";
import { ReviewTrendSettings } from "./ReviewTrendSettings";

const path = "/api/admin/lockdown/follow-ups";

function Ratio({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap justify-between gap-x-2">
        <span>{label}</span>
        <span className="font-medium tabular-nums">
          {value} of {total}
        </span>
      </div>
      <div
        aria-hidden="true"
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: (total ? (100 * value) / total : 0) + "%" }}
        />
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export default function ReviewTurnaroundPanel({
  weeklyFirst = false,
  settings,
  locked,
}: {
  weeklyFirst?: boolean;
  settings: TrendSettings;
  locked: boolean;
}) {
  const [days, setDays] = useState<ReviewPeriod>("30");
  const [queue, setQueue] = useState<ReviewQueue>();
  const [editing, setEditing] = useState(false);
  const client = useQueryClient();
  const { data, error, isFetching } = useQuery<ReviewTurnaround>({
    queryKey: [path, "turnaround", days],
    queryFn: async ({ signal }) =>
      (
        await apiRequest(
          "GET",
          path + "/turnaround?days=" + days,
          undefined,
          signal
        )
      ).json(),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  function openList(value: ReviewQueue, label: string, count: number) {
    const selected = queue === value;
    if (!count && !selected) return null;
    return (
      <Button
        size="sm"
        variant={selected ? "secondary" : "outline"}
        aria-expanded={selected}
        disabled={editing}
        onClick={() => setQueue(selected ? undefined : value)}
      >
        {selected ? "Hide tasks" : label}
      </Button>
    );
  }
  return (
    <section aria-label="Review turnaround" className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">High-risk review turnaround</h3>
        <Button
          variant="outline"
          size="sm"
          disabled={isFetching || editing}
          onClick={() => void client.invalidateQueries({ queryKey: [path] })}
        >
          {isFetching ? "Updating…" : "Refresh metrics"}
        </Button>
      </div>
      {settings && (
        <ReviewTrendSettings
          current={settings}
          locked={locked}
          weeks={error ? undefined : data?.weeks}
          baseline={error ? undefined : data?.trendBaseline}
        />
      )}
      {weeklyFirst && !error && data && data.weeks?.length > 0 && (
        <ReviewTrends weeks={data.weeks} expanded />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Decisions in the last</span>
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label="Decision period"
        >
          {turnaroundPeriods.map((period) => (
            <Button
              size="sm"
              key={period}
              aria-pressed={days === period}
              disabled={editing}
              variant={days === period ? "default" : "outline"}
              onClick={() => {
                if (period !== days) {
                  setDays(period);
                  setQueue(undefined);
                }
              }}
            >
              {period} days
            </Button>
          ))}
        </div>
      </div>
      {error ? (
        <p role="alert">
          Unable to load review turnaround. Refresh metrics to retry.
        </p>
      ) : !data ? (
        <p role="status">Loading review metrics…</p>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-3 rounded-md border p-3">
              <h4 className="font-semibold">Waiting now · All submissions</h4>
              {data.pending ? (
                <>
                  <dl className="grid grid-cols-2 gap-2">
                    <Metric label="Awaiting review" value={data.pending} />
                    <Metric
                      label="Oldest wait"
                      value={reviewDuration(data.oldestSeconds)}
                    />
                  </dl>
                  <Ratio
                    label={"Waiting " + longReviewHours + "h or more"}
                    value={data.longPending}
                    total={data.pending}
                  />
                  <Ratio
                    label="Past task deadline"
                    value={data.overdue}
                    total={data.pending}
                  />
                  {data.pendingCoverage && (
                    <CoverageBreakdown totals={data.pendingCoverage} />
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">
                  No submissions awaiting review.
                </p>
              )}
              {openList("pending", "View pending reviews", data.pending)}
            </div>
            <div className="space-y-3 rounded-md border p-3">
              <h4 className="font-semibold">
                Decisions · Last {data.days} days
              </h4>
              {data.approvals + data.changes ? (
                <>
                  <dl className="grid grid-cols-2 gap-2">
                    <Metric
                      label="Median to decision"
                      value={reviewDuration(data.medianSeconds)}
                    />
                    <Metric
                      label="Median to approval"
                      value={reviewDuration(data.medianApprovalSeconds)}
                    />
                    <Metric label="Approvals" value={data.approvals} />
                    <Metric label="Change requests" value={data.changes} />
                  </dl>
                  {data.approvals > 0 && (
                    <Ratio
                      label={"Approvals taking " + longReviewHours + "h+"}
                      value={data.slowApprovals}
                      total={data.approvals}
                    />
                  )}
                  <p>
                    {data.repeated} {data.repeated === 1 ? "task" : "tasks"}{" "}
                    returned at least twice
                  </p>
                  {data.decisionCoverage && (
                    <CoverageBreakdown totals={data.decisionCoverage} />
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">
                  No decisions in this period.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {openList(
                  "slowApprovals",
                  "Slow approvals",
                  data.slowApprovals
                )}
                {openList("repeated", "Repeated returns", data.repeated)}
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Wait totals sum the time for each submission through a decision or
            the last refresh. Coverage means an independent reviewer was
            eligible, even when offline. Earlier time without records is
            untracked. Eligible reviewers see escalations after{" "}
            {longReviewHours}h, regardless of the task deadline. Updated{" "}
            {new Date(data.asOf).toLocaleString()}.
          </p>
          {!weeklyFirst && data.weeks?.length > 0 && (
            <ReviewTrends weeks={data.weeks} />
          )}
        </>
      )}
      {queue && (
        <IncidentFollowUps
          key={queue}
          filter={{ queue, days }}
          onEditingChange={setEditing}
        />
      )}
    </section>
  );
}
