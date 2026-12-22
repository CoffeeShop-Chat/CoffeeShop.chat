import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReviewerReadiness } from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import EmergencyMailHealth from "./EmergencyMailHealth";
import IncidentFollowUps from "./IncidentFollowUps";
import { Button } from "../ui/button";

const statusPath = "/api/admin/lockdown";
const path = statusPath + "/follow-ups";
const queues = [
  ["atRisk", "At-risk tasks", "atRisk"],
  ["pending", "Awaiting review", "pending"],
  ["blocked", "Blocked reviews", "uncovered"],
] as const;
type Queue = (typeof queues)[number][2];
const count = (n: number, label: string) =>
  n + " " + label + (n === 1 ? "" : "s");

function Roster({ reviewers }: Pick<ReviewerReadiness, "reviewers">) {
  return (
    <div className="space-y-2">
      <h5 className="font-semibold">
        Before suspending or removing a reviewer
      </h5>
      <p className="text-xs text-muted-foreground">
        These counts show what would happen if each person lost access. A
        two-step reset also removes eligibility until setup is complete.
        Emergency action can still proceed.
      </p>
      <ul className="divide-y rounded-md border px-3">
        {reviewers.map((person) => (
          <li key={person.username} className="space-y-1 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <span className="break-all font-medium">
                {person.username}
                {person.mine && " (you)"}
              </span>
              <span className="text-xs text-muted-foreground">
                {count(person.owned, "open task")} owned
              </span>
            </div>
            {person.solePending > 0 && (
              <p className="font-semibold text-destructive">
                {count(person.solePending, "pending review")} would be blocked.
              </p>
            )}
            {person.soleUpcoming > 0 && (
              <p className="font-medium text-warn-text">
                {count(person.soleUpcoming, "unsubmitted task")} would lose
                independent review coverage.
              </p>
            )}
            {!person.solePending && !person.soleUpcoming && (
              <p className="text-muted-foreground">
                No tasks depend on this person alone for review.
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const levels = {
  critical: "Critical · No independent reviewer",
  warning: "Warning · No backup reviewer",
  recovered: "Coverage restored",
};

function ShortageHistory({
  shortages,
  staffMailEnabled,
}: Pick<ReviewerReadiness, "shortages" | "staffMailEnabled">) {
  return (
    <div className="space-y-2">
      {staffMailEnabled === false && (
        <p className="font-medium text-warn-text">
          Staff email is disabled. Shortages are still recorded here.
        </p>
      )}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer font-semibold">
          Reviewer shortage history
        </summary>
        <p className="mt-2 text-xs text-muted-foreground">
          The monitor checks every minute and escalates after 24 hours. The
          latest ten changes include email acceptance times, including
          blocked-review alerts that covered the same shortage.
        </p>
        {shortages?.length ? (
          <ol className="mt-2 divide-y">
            {shortages.map((event) => (
              <li key={event.occurredAt} className="space-y-1 py-2">
                <p
                  className={
                    event.level === "critical"
                      ? "font-medium text-destructive"
                      : "font-medium"
                  }
                >
                  {levels[event.level]}
                  {event.escalated && " · Escalated"}
                </p>
                <p>
                  <time dateTime={event.occurredAt}>
                    {new Date(event.occurredAt).toLocaleString()}
                  </time>{" "}
                  · {count(event.eligible, "eligible super admin")}
                </p>
                {event.startedAt !== event.occurredAt && (
                  <p className="text-muted-foreground">
                    Shortage began{" "}
                    <time dateTime={event.startedAt}>
                      {new Date(event.startedAt).toLocaleString()}
                    </time>
                  </p>
                )}
                {event.sentAt.length ? (
                  <details>
                    <summary className="cursor-pointer">
                      {count(event.sentAt.length, "email")} accepted
                    </summary>
                    <ul>
                      {event.sentAt.map((stamp, i) => (
                        <li key={i}>
                          <time dateTime={stamp}>
                            {new Date(stamp).toLocaleString()}
                          </time>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  <p className="text-muted-foreground">
                    No email recorded for this change.
                  </p>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2">No shortages recorded yet.</p>
        )}
      </details>
    </div>
  );
}

const contactLabels = {
  ready: "Configured",
  unset: "No contact set",
  invalid: "Invalid contact",
  mailDisabled: "Email disabled",
};
const noticeTitles = {
  alert: "Initial alert",
  reminder: "24-hour reminder",
  recovery: "Recovery notice",
};
function EmergencyHistory({
  emergencyStatus,
  emergencies,
  emergencyHealth,
  asOf,
  locked,
  disabled,
}: Pick<
  ReviewerReadiness,
  "emergencyStatus" | "emergencies" | "emergencyHealth" | "asOf"
> & { locked: boolean; disabled: boolean }) {
  if (!emergencyStatus) return null;
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-semibold">
        Emergency operator alerts ·{" "}
        <span
          className={emergencyStatus !== "ready" ? "text-warn-text" : undefined}
        >
          {contactLabels[emergencyStatus]}
        </span>
        {emergencyHealth?.due && (
          <span className="text-warn-text"> · Test due</span>
        )}
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        When no eligible super admins remain, the operator gets an alert, one
        reminder after 24 hours and a recovery notice when the first admin
        returns. Independent review may still need another admin.
      </p>
      {emergencyStatus !== "ready" && (
        <p className="mt-2 font-medium">
          Ask the server operator to{" "}
          {emergencyStatus === "mailDisabled"
            ? "enable staff email"
            : "configure a monitored emergency mailbox"}
          .
        </p>
      )}
      {emergencyHealth && (
        <EmergencyMailHealth
          health={emergencyHealth}
          asOf={asOf}
          ready={emergencyStatus === "ready"}
          locked={locked}
          disabled={disabled}
          path={path}
        />
      )}
      {emergencies?.length ? (
        <ol className="mt-2 divide-y">
          {emergencies.map((event) => (
            <li key={event.startedAt} className="space-y-1 py-2">
              <p className="font-medium">
                No eligible super admins ·{" "}
                <time dateTime={event.startedAt}>
                  {new Date(event.startedAt).toLocaleString()}
                </time>
              </p>
              {event.restoredAt && (
                <p>
                  First admin returned ·{" "}
                  <time dateTime={event.restoredAt}>
                    {new Date(event.restoredAt).toLocaleString()}
                  </time>
                </p>
              )}
              {event.notices.length ? (
                event.notices.map((notice, i) => (
                  <div key={i} className="text-xs text-muted-foreground">
                    <p className="font-medium text-foreground">
                      {noticeTitles[notice.stage]}
                    </p>
                    {notice.lastFailedAt && (
                      <p className="text-warn-text">
                        {count(notice.failures, "failed attempt")} · Last
                        failure{" "}
                        <time dateTime={notice.lastFailedAt}>
                          {new Date(notice.lastFailedAt).toLocaleString()}
                        </time>
                      </p>
                    )}
                    {notice.sentAt && (
                      <p>
                        Accepted{" "}
                        <time dateTime={notice.sentAt}>
                          {new Date(notice.sentAt).toLocaleString()}
                        </time>
                      </p>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground">
                  No operator email recorded.
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2">No periods without eligible admins recorded.</p>
      )}
    </details>
  );
}

export default function ReviewerReadinessPanel({
  locked = false,
}: {
  locked?: boolean;
}) {
  const client = useQueryClient();
  const [queue, select] = useState<Queue>();
  const [editing, setEditing] = useState(false);
  const { data, isFetching, isError } = useQuery<ReviewerReadiness>({
    queryKey: [path, "readiness"],
    queryFn: async ({ signal }) =>
      (await apiRequest("GET", path + "/readiness", undefined, signal)).json(),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: [path] });
    void client.invalidateQueries({ queryKey: [statusPath], exact: true });
  };
  return (
    <section
      aria-label="Reviewer readiness"
      className="space-y-4 border-t pt-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-semibold">Reviewer readiness</h4>
          {data && !isError && (
            <p className="text-xs text-muted-foreground">
              Open high-risk work · Checked{" "}
              <time dateTime={data.asOf}>
                {new Date(data.asOf).toLocaleString()}
              </time>
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={isFetching || editing}
          onClick={refresh}
        >
          {isFetching ? "Checking…" : "Refresh readiness"}
        </Button>
      </div>
      {isError ? (
        <p role="alert">
          Unable to check reviewer readiness. Refresh before changing staff
          access.
        </p>
      ) : !data ? (
        <p role="status">Checking reviewer readiness…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-md bg-muted p-3">
              <p className="text-2xl font-semibold tabular-nums">
                {data.reviewers.length}
              </p>
              <p className="text-xs">Eligible super admins</p>
            </div>
            {queues.map(([key, title, value]) => (
              <button
                key={key}
                type="button"
                className="rounded-md border p-3 text-left enabled:hover:bg-muted disabled:opacity-70 aria-expanded:border-primary aria-expanded:bg-muted"
                aria-expanded={queue === value}
                aria-label={
                  (queue === value ? "Hide " : "View ") +
                  title.toLowerCase() +
                  " (" +
                  data[key] +
                  ")"
                }
                disabled={editing || (!data[key] && queue !== value)}
                onClick={() => select(queue === value ? undefined : value)}
              >
                <span
                  className={
                    "block text-2xl font-semibold tabular-nums " +
                    (key === "blocked" && data.blocked
                      ? "text-destructive"
                      : "")
                  }
                >
                  {data[key]}
                </span>
                <span
                  className={
                    "text-xs " +
                    (data[key] ? "underline underline-offset-2" : "")
                  }
                >
                  {title}
                </span>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Blocked reviews are waiting with no eligible reviewer. At-risk tasks
            have no backup reviewer or need a new owner. The at-risk count
            excludes blocked reviews.
          </p>
          {data.reviewers.length < 3 && (
            <p
              role="status"
              className="rounded-md border border-warn-text/40 bg-muted p-3 font-medium"
            >
              {data.reviewers.length < 2
                ? "No independent review is possible for a new assignment. The owner cannot approve their own work."
                : "Each new assignment has one independent reviewer and no backup."}
            </p>
          )}
          <ShortageHistory
            shortages={data.shortages}
            staffMailEnabled={data.staffMailEnabled}
          />
          <EmergencyHistory
            emergencyStatus={data.emergencyStatus}
            emergencies={data.emergencies}
            emergencyHealth={data.emergencyHealth}
            asOf={data.asOf}
            locked={locked}
            disabled={editing || isFetching}
          />
          {queue && (
            <IncidentFollowUps
              key={queue}
              filter={{ queue }}
              onEditingChange={setEditing}
            />
          )}
          <Roster reviewers={data.reviewers} />
          <div className="space-y-1 rounded-md bg-muted p-3">
            <h5 className="font-semibold">Restore coverage</h5>
            <p>
              Ask the server operator to arrange another authorized super admin.
              They must be active and complete two-step sign-in. They can be
              offline.
            </p>
            <p>
              Refresh readiness and open the affected tasks. Reassign work if
              its owner lost access. Return a pending submission for changes
              before reassigning it.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
