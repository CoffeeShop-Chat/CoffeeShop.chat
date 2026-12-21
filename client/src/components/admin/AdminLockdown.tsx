import IncidentFollowUps from "./IncidentFollowUps";
import ReviewTurnaroundPanel from "./ReviewTurnaroundPanel";
import ReviewerReadinessPanel from "./ReviewerReadinessPanel";
import {
  longReviewHours,
  trendThresholds as defaults,
} from "@shared/incidentFollowUps";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import LockdownReports from "./LockdownReports";
import { Bell, ShieldAlert } from "lucide-react";
import {
  lockdownMinutes,
  lockdownTitles,
  spikeLimit,
  spikeWindowSeconds,
  type LockdownAlert,
  type LockdownStatus,
  type LockdownAction,
} from "@shared/adminLockdown";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const path = "/api/admin/lockdown";
const titles = {
  start: "Start lockdown",
  extend: "Extend lockdown",
  end: "End lockdown",
};
const when = (value: string) => new Date(value).toLocaleString();
const responseOptions =
  "Super admins can investigate, suspend moderators, pause features and handle emergency holds.";
const count = (n: number, item: string) =>
  n + " " + item + (n === 1 ? "" : "s");

function alertText(event: Pick<LockdownAlert, "kind">) {
  if (event.kind === "spike")
    return (
      "At least " +
      spikeLimit +
      " requests blocked in " +
      spikeWindowSeconds +
      " seconds"
    );
  return lockdownTitles[event.kind];
}

function LockdownNotices({
  status,
  live,
}: {
  status: LockdownStatus;
  live: boolean;
}) {
  const client = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [review, setReview] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const pending = status.pendingAlerts?.items ?? [];
  const total = status.pendingAlerts?.total ?? 0;
  const recent = (status.alerts ?? []).filter(
    (alert) => !pending.some((item) => item.id === alert.id)
  );
  const latest = recent[0];
  const showLatest = latest && latest.id === status.alerts?.[0]?.id;
  const history = showLatest ? recent.slice(1) : recent;

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 5000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function acknowledge(id: string) {
    if (saving || review !== id || !pending.some((item) => item.id === id))
      return;
    setSaving(true);
    setError("");
    try {
      await apiRequest("POST", path + "/alerts/" + id + "/acknowledge", {
        confirmed: true,
      });
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error && err.message.startsWith("409:")
          ? "This alert is no longer available for acknowledgment. Check the updated list."
          : "Could not confirm acknowledgment. Check the updated list before trying again."
      );
    } finally {
      setReview(undefined);
      await client.invalidateQueries({ queryKey: [path], exact: true });
      setSaving(false);
    }
  }

  if (!latest && !total && !error && !saved) return null;
  return (
    <Card className="space-y-2 p-3">
      {(latest || total > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role={total ? "alert" : "status"} className="min-w-0">
            <h3 className="flex items-center gap-2 font-semibold">
              <Bell aria-hidden className="size-4 shrink-0" />
              {total
                ? "Critical alerts to acknowledge (" + total + ")"
                : alertText(latest)}
            </h3>
            <p className="pl-6 text-xs text-muted-foreground">
              {!total && when(latest.occurredAt) + " · "}
              {live ? "Live updates" : "Checking every 30 seconds"}
              {" · "}
              {status.mailEnabled
                ? "Staff email configured"
                : "Panel alerts only"}
            </p>
            {total > 0 && showLatest && (
              <p className="mt-1 pl-6">
                {alertText(latest)} · {when(latest.occurredAt)}
              </p>
            )}
            {showLatest && latest.acknowledgedAt && (
              <p className="break-words pl-6 text-xs">
                Acknowledged by {latest.acknowledgedBy ?? "former staff"} ·{" "}
                {when(latest.acknowledgedAt)}
              </p>
            )}
          </div>
          {history.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded
                ? "Hide earlier alerts"
                : "Earlier alerts (" + history.length + ")"}
            </Button>
          )}
        </div>
      )}
      {total > 0 && (
        <>
          {total > pending.length && (
            <p>Showing the {pending.length} oldest alerts first.</p>
          )}
          <ul className="divide-y border-t">
            {pending.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div>
                  <p className="font-medium">{alertText(item)}</p>
                  <p className="text-xs text-muted-foreground">
                    {when(item.occurredAt)}
                  </p>
                  <p
                    className={
                      item.overdue
                        ? "text-destructive font-medium"
                        : "text-muted-foreground"
                    }
                  >
                    {item.overdue ? "Overdue since " : "Acknowledge by "}
                    {when(item.dueAt)}
                  </p>
                </div>
                {review === item.id ? (
                  <div className="w-full space-y-2">
                    <p>
                      Confirm you reviewed this alert for the team. This stops
                      further reminders for this alert and leaves lockdown
                      unchanged.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={saving}
                        onClick={() => void acknowledge(item.id)}
                      >
                        {saving ? "Saving…" : "Confirm acknowledgment"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={saving}
                        onClick={() => setReview(undefined)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    aria-label={
                      "Acknowledge " +
                      alertText(item) +
                      " at " +
                      when(item.occurredAt)
                    }
                    onClick={() => {
                      setReview(item.id);
                      setSaved(false);
                      setError("");
                    }}
                  >
                    Acknowledge
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {saved && !saving && (
        <p role="status">Alert acknowledged for the team.</p>
      )}
      {(pending.some((item) => item.kind === "spike") ||
        (!total && latest?.kind === "spike")) && (
        <p className="pl-6">
          Repeated attempts count separately. Check Incident reports for a
          breakdown.
        </p>
      )}
      {expanded && history.length > 0 && (
        <ul className="divide-y border-t">
          {history.map((event) => (
            <li
              className="flex flex-wrap justify-between gap-x-3 py-2"
              key={event.id}
            >
              <span>{alertText(event)}</span>
              <time
                dateTime={event.occurredAt}
                className="text-muted-foreground"
              >
                {when(event.occurredAt)}
              </time>
              {event.acknowledgedAt && (
                <p className="w-full break-words text-xs">
                  Acknowledged by {event.acknowledgedBy ?? "former staff"} ·{" "}
                  {when(event.acknowledgedAt)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function AdminLockdown() {
  const client = useQueryClient();
  const [panel, setPanel] = useState<
    | "reports"
    | "tasks"
    | "turnaround"
    | "escalated"
    | "uncovered"
    | "trends"
    | "readiness"
  >();
  const showReports = panel === "reports";
  const showTasks = panel === "tasks";
  const showReadiness = panel === "readiness";
  const showTurnaround = panel === "turnaround" || panel === "trends";
  const showEscalations = panel === "escalated";
  const showBlocked = panel === "uncovered";
  const status = useQuery<LockdownStatus>({
    queryKey: [path],
    queryFn: async ({ signal }) =>
      (await apiRequest("GET", path, undefined, signal)).json(),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const [live, setLive] = useState(false);
  useEffect(() => {
    // Keep the status poll as a fallback when a proxy buffers or blocks SSE.
    if (typeof EventSource === "undefined") return;
    let stream: EventSource;
    try {
      stream = new EventSource(path + "/events");
    } catch {
      return;
    }
    stream.onmessage = () => {
      setLive(true);
      void client.invalidateQueries({ queryKey: [path], exact: true });
    };
    stream.onerror = () => setLive(false);
    return () => stream.close();
  }, [client]);
  const current = status.data;
  const trend = current?.reviewTrendAlert;
  const thresholds = current?.trendSettings?.thresholds ?? defaults;
  const blocked = current?.followUps?.withoutReviewer ?? 0;
  useEffect(() => {
    if (showBlocked && !blocked) setPanel(undefined);
  }, [showBlocked, blocked]);
  const [choice, choose] = useState<{
    action: LockdownAction;
    revision: string | null;
  }>();
  const [minutes, setMinutes] = useState(60);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [confirmed, confirm] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const action = choice?.action;
  const stale =
    choice &&
    (choice.revision !== current?.revision ||
      current?.active !== (action !== "start"));
  const ready =
    !!current &&
    !status.isError &&
    !!choice &&
    !stale &&
    confirmed &&
    reason.trim().length >= 10 &&
    code.length === 6 &&
    !busy;
  function select(next?: LockdownAction) {
    setPanel(undefined);
    choose(
      next && current ? { action: next, revision: current.revision } : undefined
    );
    setCode("");
    setReason("");
    setMinutes(60);
    confirm(false);
    setError("");
    setResult("");
  }
  async function save() {
    if (!ready || !choice || !action) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest("POST", path, {
        action,
        ...(action === "end" ? {} : { minutes }),
        revision: choice.revision,
        reason: reason.trim(),
        confirmed,
        code,
      });
      const updated: LockdownStatus = await res.json();
      await client.cancelQueries({ queryKey: [path] });
      client.setQueryData([path], updated);
      for (const key of [
        "/api/admin/moderator-sessions",
        "/api/admin/moderator-access",
        "/api/admin/approvals",
      ]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
      select();
      if (action === "end")
        setResult("Lockdown ended. Eligible moderators must sign in again.");
    } catch (err) {
      setError(
        err instanceof Error && /^(400|403|409|429): /.test(err.message)
          ? err.message.slice(5)
          : "Could not confirm the change. Check the current status before trying again."
      );
      setCode("");
      confirm(false);
      void status.refetch();
    } finally {
      setBusy(false);
    }
  }
  if (!current || typeof current.active !== "boolean" || status.isError) {
    if (status.isPending)
      return (
        <p role="status" className="mb-4 text-sm">
          Checking lockdown status…
        </p>
      );
    return (
      <Card className="mb-4 flex flex-wrap items-center gap-3 p-3 text-sm">
        <span role="alert">
          Lockdown status unavailable.
          {current?.active && current.until && (
            <strong className="block text-destructive">
              Last known status was active with a scheduled end of{" "}
              {when(current.until)}. Retry to confirm.
            </strong>
          )}
        </span>
        <Button
          size="sm"
          disabled={status.isFetching}
          variant="outline"
          onClick={() => void status.refetch()}
        >
          Retry status
        </Button>
      </Card>
    );
  }
  const reportButton = (
    <Button
      size="sm"
      variant="outline"
      aria-expanded={showReports}
      aria-controls="lockdown-reports"
      onClick={() => setPanel(showReports ? undefined : "reports")}
    >
      {showReports ? "Hide reports" : "Incident reports"}
    </Button>
  );
  return (
    <section aria-label="Emergency lockdown" className="mb-4 space-y-3 text-sm">
      {current.active ? (
        <Card className="space-y-2 border-destructive p-4">
          <div role="status">
            <h2 className="flex items-center gap-2 font-bold text-destructive">
              <ShieldAlert className="size-5" />
              Emergency lockdown active
            </h2>
            <p className="mt-1 font-semibold">
              Ends {when(current.until!)} ·{" "}
              {count(current.sessionsEnded, "session")} ended
            </p>
            <p className="break-words text-muted-foreground">
              Last changed by {current.changedBy ?? "former staff"}
              {current.changedAt && " · " + when(current.changedAt)}
            </p>
          </div>
          <p>
            Moderator sign-in, routine admin changes and CSV exports are frozen.{" "}
            {responseOptions}
          </p>
          {!choice && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => select("extend")}
              >
                Extend lockdown
              </Button>
              <Button size="sm" variant="outline" onClick={() => select("end")}>
                End lockdown
              </Button>
              {reportButton}
            </div>
          )}
        </Card>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="text-muted-foreground">
            {result ||
              "Lockdown off · " +
                count(current.sessions, "active moderator session") +
                " · " +
                count(current.pending, "unfinished sign-in")}
          </span>
          {!choice && (
            <div className="flex flex-wrap gap-2">
              {reportButton}
              <Button
                variant="outline"
                size="sm"
                onClick={() => select("start")}
              >
                <ShieldAlert className="mr-2 size-4" />
                Emergency lockdown
              </Button>
            </div>
          )}
        </div>
      )}
      <LockdownNotices status={current} live={live} />
      {!choice && current.followUps && (
        <Card className="space-y-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-medium">
                Incident follow-ups · {current.followUps.open} open
              </span>
              {current.followUps.awaitingReview > 0 && (
                <strong>
                  {" "}
                  · {current.followUps.awaitingReview} awaiting review
                </strong>
              )}
              {current.followUps.overdue > 0 && (
                <strong className="text-destructive">
                  {" "}
                  · {current.followUps.overdue} overdue
                </strong>
              )}
              {current.followUps.unassigned > 0 && (
                <span> · {current.followUps.unassigned} to reassign</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-expanded={showReadiness}
                onClick={() =>
                  setPanel(showReadiness ? undefined : "readiness")
                }
              >
                {showReadiness ? "Hide readiness" : "Reviewer readiness"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-expanded={showTurnaround}
                onClick={() =>
                  setPanel(showTurnaround ? undefined : "turnaround")
                }
              >
                {showTurnaround ? "Hide turnaround" : "Review turnaround"}
              </Button>
              {(current.followUps.open > 0 || showTasks) && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-expanded={showTasks}
                  onClick={() => setPanel(showTasks ? undefined : "tasks")}
                >
                  {showTasks ? "Hide tasks" : "View tasks"}
                </Button>
              )}
            </div>
          </div>
          {blocked > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3">
              <div role="status" className="min-w-0 flex-1 basis-72 space-y-1">
                <p className="font-semibold text-destructive">
                  {count(blocked, "high-risk submission")} without an
                  independent reviewer
                </p>
                <p>
                  Ask the server operator to arrange another active super admin
                  with two-step sign-in.
                  {!current.mailEnabled && " Staff email is off."}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                aria-expanded={showBlocked}
                onClick={() => setPanel(showBlocked ? undefined : "uncovered")}
              >
                {showBlocked ? "Hide blocked reviews" : "View blocked reviews"}
              </Button>
            </div>
          )}
          {(current.followUps.escalatedForYou > 0 || showEscalations) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 p-3">
              <div role="status">
                {current.followUps.escalatedForYou > 0 ? (
                  <>
                    <p className="font-semibold">
                      {count(
                        current.followUps.escalatedForYou,
                        "high-risk submission"
                      )}{" "}
                      waiting {longReviewHours}h or more
                    </p>
                    <p>
                      You can review{" "}
                      {current.followUps.escalatedForYou === 1
                        ? "this submission"
                        : "these submissions"}
                      .{!current.mailEnabled && " Staff email is off."}
                    </p>
                  </>
                ) : (
                  "No escalated reviews waiting for you."
                )}
              </div>
              <Button
                size="sm"
                aria-expanded={showEscalations}
                onClick={() =>
                  setPanel(showEscalations ? undefined : "escalated")
                }
              >
                {showEscalations ? "Hide escalations" : "View escalations"}
              </Button>
            </div>
          )}
          {trend && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/5 p-3">
              <div role="status" className="min-w-0 flex-1 basis-72 space-y-1">
                <p className="font-semibold">
                  Weekly review alert ·{" "}
                  <span className="inline-block">
                    Week of {trend.weekStart} UTC
                  </span>
                </p>
                {trend.slower && (
                  <p>
                    Median time to a decision rose by at least{" "}
                    {thresholds.increasePercent}%
                    {thresholds.increaseHours > 0 &&
                      " and " + count(thresholds.increaseHours, "hour")}{" "}
                    compared with the preceding week. Both weeks had at least{" "}
                    {count(thresholds.decisions, "decision")}.
                  </p>
                )}
                {trend.recurringGaps && (
                  <p>
                    {thresholds.blockedPercent > 0
                      ? "At least " +
                        thresholds.blockedPercent +
                        "% of tracked wait time was without an eligible independent reviewer"
                      : "Submissions waited without an eligible independent reviewer"}{" "}
                    {thresholds.coverageWeeks === 2
                      ? "in both of the last two complete weeks."
                      : "in each of the last " +
                        thresholds.coverageWeeks +
                        " complete weeks."}
                  </p>
                )}
                {!current.mailEnabled && (
                  <p className="text-xs">Staff email is off.</p>
                )}
              </div>
              {!showTurnaround && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPanel("trends")}
                >
                  View weekly trends
                </Button>
              )}
            </div>
          )}
          {showBlocked && blocked > 0 && (
            <IncidentFollowUps
              key={"uncovered-" + blocked}
              filter={{ queue: "uncovered" }}
            />
          )}
          {showEscalations && (
            <IncidentFollowUps
              key="escalated"
              filter={{ queue: "escalated" }}
            />
          )}
          {showTasks && <IncidentFollowUps />}
          {showReadiness && <ReviewerReadinessPanel locked={current.active} />}
          {showTurnaround && (
            <ReviewTurnaroundPanel
              weeklyFirst={panel === "trends"}
              settings={current.trendSettings}
              locked={current.active}
            />
          )}
        </Card>
      )}
      {showReports && (
        <LockdownReports key={String(current.revision) + current.active} />
      )}
      {choice && action && (
        <Card className="space-y-4 p-4">
          <h3 className="text-lg font-semibold">{titles[action]}?</h3>
          {stale ? (
            <p role="alert">
              Lockdown status changed. Cancel and review the current status.
            </p>
          ) : (
            <>
              {action === "start" && (
                <>
                  <p>
                    Every moderator session and unfinished moderator sign-in
                    will end immediately. Pending permission requests will
                    become stale. Existing permissions and member sessions stay
                    in place.
                  </p>
                  <p>
                    This will freeze moderator sign-in, routine admin changes
                    and CSV exports. {responseOptions}
                  </p>
                </>
              )}
              {action === "end" ? (
                <p>
                  Routine changes and eligible moderator sign-ins will resume
                  now. Revoked sessions and stale requests stay closed.
                  Individual suspensions remain in effect.
                </p>
              ) : (
                <div>
                  <p className="mb-2 font-medium">
                    {action === "extend"
                      ? "Add to the current deadline"
                      : "Lockdown duration"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {lockdownMinutes.map((m) => (
                      <Button
                        key={m}
                        size="sm"
                        disabled={busy}
                        variant={m === minutes ? "default" : "outline"}
                        aria-pressed={m === minutes}
                        onClick={() => {
                          setMinutes(m);
                          confirm(false);
                        }}
                      >
                        {m === 15
                          ? "15 minutes"
                          : m === 60
                          ? "1 hour"
                          : "4 hours"}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <label className="block">
                Incident reason (10–500 characters)
                <Textarea
                  className="mt-1"
                  disabled={busy}
                  value={reason}
                  maxLength={500}
                  onChange={(e) => {
                    setReason(e.target.value);
                    confirm(false);
                  }}
                />
              </label>
              <label className="block">
                Fresh authenticator code
                <Input
                  className="mt-1 max-w-48 font-mono tracking-widest"
                  disabled={busy}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  maxLength={6}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {action === "start"
                  ? "I confirm all moderators must be signed out now."
                  : action === "extend"
                  ? "I confirm the incident still requires lockdown."
                  : "I confirm it is safe to resume routine operations."}
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {!stale && (
              <Button
                variant={action === "extend" ? "default" : "destructive"}
                disabled={!ready}
                onClick={save}
              >
                {busy ? "Saving…" : titles[action]}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => select()}>
              Cancel
            </Button>
          </div>
        </Card>
      )}
    </section>
  );
}
