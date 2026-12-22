import {useGrant} from "./AdminPermissions";
import { useLayoutEffect, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowLeft, History, RefreshCw } from "lucide-react";
import type { AccountTimeline, TimelineEvent } from "@shared/moderation";
import { confirmedHistoryDays } from "@shared/moderation";
import { apiRequest } from "@/lib/queryClient";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../ui/sheet";
import { Button } from "../ui/button";
import { Deadline } from "./ReviewDeadlines";

const labels: Record<TimelineEvent["event"], string> = {
  opened: "Report opened",
  dismissed: "Report dismissed",
  reviewed: "Review completed",
  warn: "Warning issued",
  restrict: "Restriction applied",
  ban: "Account banned",
  unban: "Ban lifted",
  age_review: "Age review requested",
  escalate: "Second review requested",
};
const local = (iso: string) => new Date(iso).toLocaleString();
const filters = {
  all: "All events",
  reports: "Reports",
  actions: "Actions",
  confirmed: "Confirmed",
};
const decisions = {
  suspend: "Account suspended",
  warn: "Warning issued",
  restrict: "Restriction applied",
  ban: "Account banned",
  delete_post: "Post removed",
};

function Entry({
  event,
  currentCase,
  onFocusCase,
}: {
  event: TimelineEvent;
  currentCase?: string;
  onFocusCase?: (caseId: string, key: string) => void;
}) {
  const isCurrent = event.caseId === currentCase;
  const isEnforcement = ["ban", "restrict", "warn"].includes(event.event);
  const dismissed = event.status === "dismissed";
  const label =
    event.event === "opened" && event.automatic
      ? "Automatic review opened"
      : event.event === "ban" && event.expiresAt
      ? "Account suspended"
      : labels[event.event];
  return (
    <li className="relative border-l pl-5 pb-5 last:pb-0">
      <span
        aria-hidden="true"
        className={
          "absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-background " +
          (isEnforcement
            ? "bg-warn"
            : dismissed
            ? "bg-muted-foreground/50"
            : "bg-primary")
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{label}</span>
        {event.confirmedAction && (
          <span className="text-xs font-medium text-crema-text">
            Confirmed · {decisions[event.confirmedAction]}
          </span>
        )}
        {event.event === "opened" && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs capitalize">
            {event.status}
          </span>
        )}
        {isCurrent && (
          <span className="text-xs text-crema-text">This case</span>
        )}
      </div>
      <time
        className="block mt-0.5 text-xs text-muted-foreground"
        dateTime={event.at}
      >
        {local(event.at)}
      </time>
      <p className="mt-1 text-sm">
        {event.category}
        {event.caseId &&
          (onFocusCase ? (
            <button
              type="button"
              data-case-event={event.key}
              className="ml-1 text-xs font-medium text-crema-text underline underline-offset-2"
              onClick={() =>
                event.caseId && onFocusCase(event.caseId, event.key)
              }
            >
              Case history #{event.caseId.slice(0, 8)}
            </button>
          ) : (
            <span className="ml-1 font-mono text-xs text-muted-foreground">
              #{event.caseId.slice(0, 8)}
            </span>
          ))}
        {isEnforcement && (
          <span>
            {event.category || event.caseId ? " · " : ""}
            {event.automatic ? "Automatic" : "Moderator"}
          </span>
        )}
      </p>
      {event.event === "opened" && event.dueAt && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs">
          <span className="capitalize">{event.priority} priority</span>
          <Deadline item={event} />
        </div>
      )}
      {event.expiresAt && (
        <p className="text-xs text-muted-foreground">
          Recorded end · {local(event.expiresAt)}
        </p>
      )}
    </li>
  );
}

function useHistoryQuery(
  userId: string,
  scope: keyof typeof filters,
  caseId?: string | null
) {
  const url = "/api/admin/users/" + userId + "/risk-timeline";
  return useInfiniteQuery({
    queryKey: [url, scope, caseId === undefined ? "account" : caseId],
    enabled: caseId !== null,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ scope });
      if (caseId) params.set("caseId", caseId);
      if (pageParam) params.set("cursor", pageParam);
      return (
        await apiRequest("GET", url + "?" + params)
      ).json() as Promise<AccountTimeline>;
    },
    getNextPageParam: (page) => page.next,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

function HistoryList({
  userId,
  currentCase,
}: {
  userId: string;
  currentCase?: string;
}) {
  const [scope, setScope] = useState<keyof typeof filters>("all");
  const [focused, setFocused] = useState<string | null>(null);
  // Keep the previous scope and its loaded pages while reading one case.
  const account = useHistoryQuery(userId, scope);
  const single = useHistoryQuery(userId, "all", focused);
  const query = focused ? single : account;
  const thisCase = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const origin = useRef<string | null>(null);
  function focusCase(caseId: string, key: string) {
    origin.current = key;
    setFocused(caseId);
  }
  useLayoutEffect(() => {
    if (focused) {
      back.current?.focus();
      back.current?.scrollIntoView({ block: "nearest" });
    } else if (origin.current) {
      const trigger =
        origin.current === "current"
          ? thisCase.current
          : Array.from(
              list.current?.querySelectorAll<HTMLButtonElement>(
                "[data-case-event]"
              ) ?? []
            ).find((button) => button.dataset.caseEvent === origin.current);
      trigger?.focus();
      origin.current = null;
    }
  }, [focused]);
  const current = query.data?.pages[0].current;
  const confirmed = query.data?.pages[0].confirmedCount;
  const events = query.data?.pages.flatMap((page) => page.events) ?? [];
  return (
    <>
      {current && (
        <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Current access</h3>
            <Button
              variant="ghost"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw className="mr-1 size-3" />
              Refresh
            </Button>
          </div>
          {current.banned && (
            <p className="text-destructive">
              {current.banUntil
                ? "Suspended until " + local(current.banUntil)
                : "Banned permanently"}
            </p>
          )}
          {current.paused && <p>Access paused for safety review</p>}
          {current.restrictedUntil && (
            <p>
              Contact restricted until {local(current.restrictedUntil)} at the
              latest
            </p>
          )}
          {!current.banned && !current.paused && !current.restrictedUntil && (
            <p>No active moderation restrictions</p>
          )}
        </div>
      )}
      {!focused && confirmed != null && (
        <div className="text-sm">
          <h3 className="font-semibold">
            {confirmed} confirmed {confirmed === 1 ? "case" : "cases"} in the
            last {confirmedHistoryDays} days
          </h3>
          <p className="text-xs text-muted-foreground">
            Counts moderator decisions linked to reports. Dismissals, temporary
            review limits and disputed or lifted bans are excluded.
          </p>
        </div>
      )}
      {focused ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            ref={back}
            size="sm"
            variant="outline"
            onClick={() => setFocused(null)}
          >
            <ArrowLeft className="mr-1 size-4" aria-hidden="true" />
            Back to timeline
          </Button>
          <h3 className="text-sm font-semibold">Case #{focused.slice(0, 8)}</h3>
        </div>
      ) : (
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label="Timeline filters"
        >
          {(Object.keys(filters) as Array<keyof typeof filters>).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={scope === key ? "default" : "outline"}
              aria-pressed={scope === key}
              onClick={() => setScope(key)}
            >
              {filters[key]}
            </Button>
          ))}
          {currentCase && (
            <Button
              ref={thisCase}
              size="sm"
              variant="outline"
              onClick={() => focusCase(currentCase, "current")}
            >
              Current case
            </Button>
          )}
        </div>
      )}
      {query.isLoading && <p role="status">Loading history…</p>}
      {query.isError && (
        <div role="alert" className="text-sm">
          Could not load history.{" "}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void (query.isFetchNextPageError
                ? query.fetchNextPage()
                : query.refetch())
            }
          >
            Retry
          </Button>
        </div>
      )}
      {query.isSuccess && !events.length && (
        <p className="text-sm text-muted-foreground">No matching history.</p>
      )}
      <ol ref={list} className="ml-1 text-sm">
        {events.map((event) => (
          <Entry
            key={event.key}
            event={event}
            currentCase={currentCase}
            onFocusCase={focused ? undefined : focusCase}
          />
        ))}
      </ol>
      {query.hasNextPage && !query.isFetchNextPageError && (
        <Button
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          Load older events
        </Button>
      )}
    </>
  );
}

export function RiskTimeline({
  userId,
  username,
  currentCase,
}: {
  userId: string;
  username: string;
  currentCase?: string;
}) {
  const [open, setOpen] = useState(false);
  if(!useGrant("investigations"))return null;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs font-medium text-crema-text hover:underline underline-offset-2"
          aria-label={"Risk timeline for " + username}
        >
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          Risk timeline
        </button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto space-y-5">
        <SheetHeader className="text-left pr-5">
          <SheetTitle className="break-words">
            Risk timeline · {username}
          </SheetTitle>
          <SheetDescription>
            Reports can be mistaken. Check the evidence before taking action.
            History views are logged.
          </SheetDescription>
        </SheetHeader>
        {open && (
          <HistoryList key={userId} userId={userId} currentCase={currentCase} />
        )}
      </SheetContent>
    </Sheet>
  );
}
