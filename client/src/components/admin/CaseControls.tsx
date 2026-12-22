import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { History, RefreshCw } from "lucide-react";
import type {
  CaseActivity,
  CaseWork,
  CaseWorkAction,
} from "@shared/moderation";
import { apiRequest } from "@/lib/queryClient";
import type { Guidance } from "@shared/enforcement";
import { Button } from "../ui/button";

// Refresh one page of ownership metadata without reloading transcripts or
// resetting a reviewer's notes. Discard responses from before a local change.
export function useCaseWork<
  T extends { id: string; status: string; work?: CaseWork }
>(
  kind: "user" | "post",
  reports: T[],
  setReports: Dispatch<SetStateAction<T[]>>
) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ids = reports
      .filter((r) => r.status === "pending" && r.work)
      .map((r) => r.id);
    if (!ids.length) {
      setFailed(false);
      return;
    }
    let stale = false;
    let busy = false;
    async function refresh() {
      if (document.hidden || stale || busy) return;
      busy = true;
      try {
        const response = await apiRequest(
          "GET",
          "/api/admin/moderation/" + kind + "/work?ids=" + ids.join(",")
        );
        const rows: Array<{ id: string; work: CaseWork; guidance?: Guidance }> =
          await response.json();
        if (stale) return;
        const current = new Map(rows.map((row) => [row.id, row]));
        setFailed(false);
        setReports((previous) =>
          previous !== reports
            ? previous
            : previous.map((row) => {
                if (!ids.includes(row.id)) return row;
                const updated = current.get(row.id);
                return updated
                  ? { ...row, work: updated.work, guidance: updated.guidance }
                  : { ...row, work: undefined, status: "closed" };
              })
        );
      } catch {
        if (!stale) setFailed(true);
      } finally {
        busy = false;
      }
    }
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stale = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reports, kind, setReports]);
  return failed;
}

export function canDecide(work?: CaseWork) {
  return !work || (!work.conflict && !work.requestedByMe && (work.owner === null || work.mine));
}

export function CaseControls({
  kind,
  id,
  work,
  pilot,
  onChange,
  refresh,
}: {
  kind: "user" | "post";
  id: string;
  work?: CaseWork;
  pilot?: boolean;
  onChange: (work: CaseWork) => void;
  refresh: () => void;
}) {
  const path = "/api/admin/moderation/" + kind + "/" + id;
  const [show, setShow] = useState(false);
  const activity = useQuery({
    queryKey: [path + "/activity"],
    enabled: show,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async () =>
      (await apiRequest("GET", path + "/activity")).json() as Promise<{
        events: CaseActivity[];
      }>,
  });
  const change = useMutation({
    mutationFn: async (action: CaseWorkAction) =>
      (await apiRequest("POST", path + "/work", { action })).json() as Promise<{
        work: CaseWork;
      }>,
    onSuccess: ({ work }) => {
      onChange(work);
      if (show) void activity.refetch();
    },
  });
  function escalate() {
    if (
      window.confirm(
        "Send this case to another moderator? It becomes urgent and only a different moderator can finish it. Confirm someone else is available."
      )
    ) {
      change.mutate("escalate");
    }
  }
  return (
    <section
      className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm"
      aria-label="Case ownership and activity"
    >
      <div className="flex flex-wrap items-center gap-2">
        {work && (
          <>
            <div className="mr-auto" role="status">
              {work.conflict && <p className="font-semibold text-warn-text">Personal connection detected. Another moderator must review this case.</p>}
              {work.secondReview && (
                <p className="font-semibold text-warn-text">
                  {work.requestedByMe
                    ? "Waiting for a different moderator"
                    : "Second review requested"}
                </p>
              )}
              <p>
                {work.owner
                  ? (work.mine
                      ? "Claimed by you"
                      : "Claimed by " + work.owner) +
                    " until " +
                    new Date(work.until!).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })
                  : "Unclaimed"}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Refresh case"
              disabled={change.isPending}
              onClick={refresh}
            >
              <RefreshCw className="size-4" />
            </Button>
            {work.conflict && work.canEscalate && !work.owner && !work.secondReview &&
              <Button size="sm" variant="outline" disabled={change.isPending} onClick={escalate}>Refer to another moderator</Button>}
            {canDecide(work) && (
              <>
                {work.mine ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={change.isPending}
                      onClick={() => change.mutate("renew")}
                    >
                      Renew for 30 min
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={change.isPending}
                      onClick={() => change.mutate("release")}
                    >
                      Release case
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={change.isPending}
                    onClick={() => change.mutate("claim")}
                  >
                    Claim for 30 min
                  </Button>
                )}
                {!pilot && work.canEscalate && !work.secondReview && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={change.isPending}
                    onClick={escalate}
                  >
                    Request second review
                  </Button>
                )}
              </>
            )}
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          <History className="mr-1 size-4" />
          Case activity
        </Button>
      </div>
      {change.isError && (
        <p role="alert">
          Unable to change ownership. Refresh the case to check its status.
        </p>
      )}
      {show && (
        <div className="border-t pt-2">
          {activity.isFetching ? (
            <p role="status">Loading activity…</p>
          ) : activity.isError ? (
            <p role="alert">
              Could not load activity.{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => void activity.refetch()}
              >
                Retry
              </Button>
            </p>
          ) : activity.data?.events.length ? (
            <>
              <p className="text-xs text-muted-foreground">
                Latest 50 staff events
              </p>
              <ol className="max-h-60 overflow-y-auto divide-y">
                {activity.data.events.map((event, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap justify-between gap-1 py-2"
                  >
                    <span>
                      <strong>{event.actor}</strong> · {event.event}
                    </span>
                    <time
                      className="text-xs text-muted-foreground"
                      dateTime={event.at}
                    >
                      {new Date(event.at).toLocaleString()}
                    </time>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p>No staff activity recorded.</p>
          )}
        </div>
      )}
    </section>
  );
}
