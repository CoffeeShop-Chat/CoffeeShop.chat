import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock } from "lucide-react";
import type {
  DeadlineCounts,
  DeadlineFilter,
  QueueItem,
  TimelineEvent,
} from "@shared/moderation";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";

export function Deadline({
  item,
}: {
  item:
    | Pick<QueueItem, "dueAt" | "deadline">
    | Pick<TimelineEvent, "dueAt" | "deadline">;
}) {
  if (!item.dueAt) return null;
  const label =
    item.deadline === "overdue"
      ? "Overdue"
      : item.deadline === "soon"
      ? "Due soon"
      : "Due";
  const color =
    item.deadline === "overdue"
      ? "text-destructive font-semibold"
      : item.deadline === "soon"
      ? "text-warn-text font-semibold"
      : "text-muted-foreground";
  return (
    <time className={"block text-xs " + color} dateTime={item.dueAt}>
      {label} ·{" "}
      {new Date(item.dueAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}
    </time>
  );
}

// Only mounted outside Moderation. The full queue already polls its own counts.
export function DeadlineAlerts({
  onOpen,
}: {
  onOpen: (filter: DeadlineFilter) => void;
}) {
  const path = "/api/admin/moderation/deadlines";
  const query = useQuery({
    queryKey: [path],
    queryFn: async () =>
      (await apiRequest("GET", path)).json() as Promise<DeadlineCounts>,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  if (query.isError)
    return (
      <p role="status" className="mb-4 text-sm text-muted-foreground">
        Review deadlines unavailable.{" "}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void query.refetch()}
        >
          Retry
        </Button>
      </p>
    );
  const counts = query.data;
  if (!counts || !(counts.overdue || counts.soon)) return null;
  return (
    <aside
      aria-label="Moderation deadlines"
      className="mb-5 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3"
    >
      <p className="mr-auto text-sm font-medium" aria-live="polite">
        Review deadlines
        <span className="sr-only">
          {" "}
          · {counts.overdue} overdue, {counts.soon} due soon
        </span>
      </p>
      {counts.overdue > 0 && (
        <Button
          size="sm"
          variant="destructive"
          onClick={() => onOpen("overdue")}
        >
          <AlertTriangle className="mr-2 size-4" aria-hidden="true" />
          Overdue · {counts.overdue}
        </Button>
      )}
      {counts.soon > 0 && (
        <Button size="sm" variant="outline" onClick={() => onOpen("soon")}>
          <Clock className="mr-2 size-4" aria-hidden="true" />
          Due soon · {counts.soon}
        </Button>
      )}
    </aside>
  );
}
