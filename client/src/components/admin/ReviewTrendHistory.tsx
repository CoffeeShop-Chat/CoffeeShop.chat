import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  trendHistoryPageSize,
  type TrendHistoryPage,
  type TrendSettings,
  type TrendThresholds,
  type TrendChange,
} from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";

export const thresholdLabels = {
  decisions: "Decisions per week",
  increasePercent: "Median increase (%)",
  increaseHours: "Median increase (hours)",
  coverageWeeks: "Consecutive weeks",
  blockedPercent: "Blocked share per week (%)",
};
const fields = Object.keys(thresholdLabels) as (keyof TrendThresholds)[];
const path = "/api/admin/lockdown";

export function ThresholdComparison({
  before,
  after,
  restoring = false,
}: {
  before: TrendThresholds;
  after: TrendThresholds;
  restoring?: boolean;
}) {
  return (
    <table className="w-full table-fixed text-left text-xs tabular-nums">
      <thead>
        <tr className="text-muted-foreground">
          <th scope="col" className="w-1/2 py-1 font-medium">
            Threshold
          </th>
          <th scope="col" className="text-right font-medium">
            {restoring ? "Current" : "Before"}
          </th>
          <th scope="col" className="text-right font-medium">
            {restoring ? "Restore" : "After"}
          </th>
        </tr>
      </thead>
      <tbody>
        {fields.map((key) => {
          const changed = before[key] !== after[key];
          if (!changed && !restoring) return null;
          return (
            <tr
              key={key}
              className={
                changed ? "border-t" : "border-t text-muted-foreground"
              }
            >
              <th scope="row" className="py-1 font-normal">
                {thresholdLabels[key]}
              </th>
              <td className="text-right">{before[key]}</td>
              <td className="text-right font-semibold">{after[key]}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function TrendAttribution({ change }: { change: TrendChange }) {
  return (
    <p className="break-words text-xs text-muted-foreground">
      {change.rollbackOf ? "Rolled back" : "Changed"} by{" "}
      <strong>{change.administrator ?? "Former administrator"}</strong> ·{" "}
      <time dateTime={change.at}>{new Date(change.at).toLocaleString()}</time>
    </p>
  );
}

export function ReviewTrendHistory({
  current,
  locked,
  offset,
  page,
  close,
  restore,
}: {
  current: TrendSettings;
  locked: boolean;
  offset: number;
  page: (offset: number) => void;
  close: () => void;
  restore: (source: TrendChange) => void;
}) {
  const client = useQueryClient();
  const url = path + "/follow-ups/trend-thresholds/history";
  const { data, error, isFetching, refetch } = useQuery<TrendHistoryPage>({
    queryKey: [url, offset],
    queryFn: async ({ signal }) =>
      (
        await apiRequest("GET", url + "?offset=" + offset, undefined, signal)
      ).json(),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const stale = data && data.revision !== current.revision;
  function refresh() {
    void client.invalidateQueries({ queryKey: [path], exact: true });
    if (offset === 0) void refetch();
    else page(0);
  }
  return (
    <section
      aria-label="Threshold change history"
      className="space-y-3 rounded-md border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">Threshold change history</h4>
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={isFetching}
            onClick={refresh}
          >
            Refresh history
          </Button>
          <Button size="sm" variant="ghost" onClick={close}>
            Close history
          </Button>
        </div>
      </div>
      {locked && (
        <p role="status">Rollbacks are paused during emergency lockdown.</p>
      )}
      {error ? (
        <p role="alert">Unable to load changes. Refresh history to retry.</p>
      ) : !data ? (
        <p role="status">Loading threshold history…</p>
      ) : stale ? (
        <p role="alert">
          Thresholds changed. Refresh history before reviewing a rollback.
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground" role="status">
            Newest first · Page {1 + offset / trendHistoryPageSize} · Local time
          </p>
          {!data.items.length && <p>No threshold changes on this page.</p>}
          <ol className="divide-y">
            {data.items.map((change, i) =>
              change ? (
                <li className="space-y-2 py-3" key={change.id}>
                  <TrendAttribution change={change} />
                  <ThresholdComparison
                    before={change.before}
                    after={change.after}
                  />
                  {fields.every(
                    (key) => change.before[key] === current.thresholds[key]
                  ) ? (
                    <p className="text-xs text-muted-foreground">
                      The earlier values are already active.
                    </p>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={locked || isFetching}
                      onClick={() => restore(change)}
                    >
                      Review rollback
                    </Button>
                  )}
                </li>
              ) : (
                <li key={i} className="py-3">
                  This change is unavailable for rollback.
                </li>
              )
            )}
          </ol>
          <div className="flex flex-wrap gap-2">
            {offset > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => page(offset - trendHistoryPageSize)}
              >
                Newer changes
              </Button>
            )}
            {data.more && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => page(offset + trendHistoryPageSize)}
              >
                Older changes
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
