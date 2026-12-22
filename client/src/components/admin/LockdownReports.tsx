import IncidentFollowUps from "./IncidentFollowUps";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  blockedActions,
  recoveryActions,
  type IncidentPage,
} from "@shared/adminLockdown";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";

const path = "/api/admin/lockdown/incidents";
const when = (value: string) => new Date(value).toLocaleString();

function Breakdown({
  title,
  labels,
  counts,
}: {
  title: string;
  labels: Record<string, string>;
  counts: Record<string, number>;
}) {
  const rows = Object.entries(labels).filter(([key]) => counts[key] > 0);
  return (
    <div>
      <h4 className="mb-1 font-semibold">
        {title} ({rows.reduce((sum, [key]) => sum + counts[key], 0)})
      </h4>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">None recorded</p>
      ) : (
        <dl className="divide-y">
          {rows.map(([key, label]) => (
            <div className="flex justify-between gap-2 py-1" key={key}>
              <dt>{label}</dt>
              <dd className="font-medium tabular-nums">{counts[key]}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export default function LockdownReports() {
  const [offset, setOffset] = useState(0);
  const [manage, setManage] = useState<string>();
  const query = useQuery<IncidentPage>({
    queryKey: [path, offset],
    queryFn: async ({ signal }) =>
      (
        await apiRequest("GET", path + "?offset=" + offset, undefined, signal)
      ).json(),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const item = query.data?.report;
  return (
    <Card
      id="lockdown-reports"
      className="space-y-4 p-4"
      aria-label="Lockdown incident reports"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Lockdown incident report</h3>
        <Button
          size="sm"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isError ? "Retry report" : "Refresh report"}
        </Button>
      </div>
      {query.isError ? (
        <p role="alert">Could not load the incident report.</p>
      ) : query.isPending ? (
        <p role="status">Loading report…</p>
      ) : !item ? (
        <p>No lockdown reports recorded.</p>
      ) : (
        <>
          <div className="break-words">
            <p className="font-medium">
              {item.state === "active"
                ? "Active until " + when(item.until)
                : item.state === "expired"
                ? "Expired automatically on " + when(item.until)
                : "Ended early by " +
                  (item.endedBy ?? "former staff") +
                  " on " +
                  when(item.endedAt!)}
            </p>
            <p>
              Started by {item.startedBy ?? "former staff"} on{" "}
              {when(item.startedAt)}
            </p>
            <p className="text-muted-foreground">
              {item.extensions}{" "}
              {item.extensions === 1 ? "extension" : "extensions"}
              {item.state === "released" &&
                " · Scheduled end " + when(item.until)}
            </p>
          </div>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              ["Moderators affected", item.moderators],
              ["Active sessions ended", item.sessions],
              ["Unfinished sign-ins ended", item.pending],
            ].map(([label, n]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-2 rounded-md bg-muted p-3 sm:block"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-8">
            <Breakdown
              title="Blocked requests"
              labels={blockedActions}
              counts={item.blocked}
            />
            <Breakdown
              title="Recovery actions"
              labels={recoveryActions}
              counts={item.recovery}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={manage === item.id}
            onClick={() => setManage(manage === item.id ? undefined : item.id)}
          >
            {manage === item.id ? "Hide follow-ups" : "Manage follow-ups"}
          </Button>
          {manage === item.id && (
            <IncidentFollowUps key={item.id} incidentId={item.id} />
          )}
          <p className="text-xs text-muted-foreground">
            Snapshot at {when(new Date(query.dataUpdatedAt).toISOString())}.
            Repeated requests count separately. Recovery counts cover actions
            logged during lockdown.
          </p>
        </>
      )}
      {(offset > 0 || query.data?.more) && (
        <div className="flex flex-wrap gap-2">
          {offset > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setOffset(offset - 1)}
            >
              Newer incident
            </Button>
          )}
          {query.data?.more && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setOffset(offset + 1)}
            >
              Older incident
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
