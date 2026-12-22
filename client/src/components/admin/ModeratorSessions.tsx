import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clock, Monitor, RefreshCw, ShieldOff } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import {
  inactivityDays,
  inactivityWarningDays,
} from "@shared/moderatorSessions";
import type {
  ModeratorSessionsRow,
  ModeratorSession,
  SessionAction,
  SessionOverview,
} from "@shared/moderatorSessions";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Card } from "../ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../ui/dialog";

const path = "/api/admin/moderator-sessions";
const when = (iso: string) => new Date(iso).toLocaleString();
const labels: Record<SessionAction, string> = {
  revoke: "End session",
  revoke_all: "Sign out everywhere",
  suspend: "Suspend access",
  restore: "Restore access",
};
const outcomes: Record<SessionAction, string> = {
  revoke: "Session ended",
  revoke_all: "Signed out everywhere",
  suspend: "Access suspended",
  restore: "Access restored",
};
const explanation: Record<SessionAction, string> = {
  revoke: "Only this session will end. Other devices stay signed in.",
  revoke_all:
    "All current sessions and unfinished sign-ins will end. The moderator can sign in again.",
  suspend:
    "All sessions will end and new admin sign-ins will be blocked. Claims and unfinished corrections will be released. Pending ban and unban requests will be cancelled. Emergency reviews stay open.",
  restore: `The moderator can sign in again with their existing permissions. A fresh ${inactivityDays}-day period begins now. Old sessions stay closed. Confirm that the account is safe to use.`,
};
type Selection = {
  row: ModeratorSessionsRow;
  action: SessionAction;
  session?: ModeratorSession;
};
function ConfirmSessionChange({
  choice,
  close,
}: {
  choice: Selection;
  close: (result?: string) => void;
}) {
  const { row, action, session } = choice;
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready =
    confirmed && reason.trim().length >= 10 && code.length === 6 && !busy;
  async function submit() {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest("POST", path + "/" + row.id, {
        revision: row.revision,
        action,
        ...(session && { sessionId: session.id }),
        code,
        reason: reason.trim(),
        confirmed,
      });
      const { count } = await res.json();
      close(
        outcomes[action] +
          " · " +
          row.username +
          (action === "restore" || action === "revoke"
            ? ""
            : " · " +
              count +
              " " +
              (count === 1 ? "session" : "sessions") +
              " ended")
      );
    } catch (err) {
      setError(
        err instanceof Error && /^(400|403|409|429): /.test(err.message)
          ? err.message.slice(5)
          : "Could not verify the result. Close this dialog and refresh the list."
      );
      setCode("");
      setConfirmed(false);
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-all">
            {labels[action]} · {row.username}
          </DialogTitle>
          <DialogDescription>
            {action === "restore" && row.reviewOverdue
              ? "This removes the suspension. Access stays paused until a super admin completes the quarterly review under Moderator access."
              : explanation[action]}
          </DialogDescription>
        </DialogHeader>
        {session && (
          <div className="rounded-lg border p-3 text-sm">
            <strong>{session.device ?? "Unknown device"}</strong> · #
            {session.id.slice(0, 8)}
            <p>Started {when(session.createdAt)}</p>
          </div>
        )}
        <label className="text-sm">
          Reason for the audit record (10–500 characters)
          <Textarea
            className="mt-1"
            maxLength={500}
            value={reason}
            disabled={busy}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <label className="text-sm">
          Fresh authenticator code
          <Input
            className="mt-1 font-mono tracking-widest"
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={6}
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            disabled={busy}
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-1"
          />
          I checked the moderator and the scope of this action.
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => close()}>
            Cancel
          </Button>
          <Button
            variant={action === "restore" ? "default" : "destructive"}
            disabled={!ready}
            onClick={submit}
          >
            {busy ? "Saving…" : labels[action]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function StaffCard({
  mail,
  row,
  choose,
}: {
  mail: boolean;
  row: ModeratorSessionsRow;
  choose: (s: Selection) => void;
}) {
  const suspended = row.suspendedAt;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="break-all font-semibold">{row.username}</h3>
          <p className={suspended ? "text-warn-text" : "text-muted-foreground"}>
            {suspended
              ? (row.suspendedForInactivity
                  ? "Suspended for inactivity · "
                  : "Suspended ") + when(suspended)
              : row.sessions.length
              ? row.sessions.length +
                (row.sessions.length === 1 ? " session" : " sessions")
              : "Signed out"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {row.lastActivity
              ? "Last panel activity · " + when(row.lastActivity)
              : "No recorded panel activity"}
          </p>
          {row.reviewOverdue && (
            <p className="mt-1 font-medium text-warn-text">
              Quarterly review overdue · Confirm permissions under Moderator
              access.
            </p>
          )}
          {!suspended && row.inactivityDeadline && (
            <p
              className={
                row.warning
                  ? "mt-1 font-medium text-warn-text"
                  : "mt-1 text-xs text-muted-foreground"
              }
            >
              {row.warning ? "Due for suspension" : "Inactivity deadline"} ·{" "}
              {when(row.inactivityDeadline)}
            </p>
          )}
          {row.warning && (
            <p className="mt-1 text-xs text-muted-foreground">
              {row.warningSent
                ? "Reminder sent"
                : mail
                ? "Reminder not yet sent"
                : "Email unavailable · Contact the moderator directly"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!!row.sessions.length && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => choose({ row, action: "revoke_all" })}
            >
              Sign out everywhere
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className={suspended ? "" : "text-destructive"}
            onClick={() =>
              choose({ row, action: suspended ? "restore" : "suspend" })
            }
          >
            {suspended ? "Restore access" : "Suspend access"}
          </Button>
        </div>
      </div>
      {row.sessions.map((session) => (
        <div
          key={session.id}
          className="flex flex-wrap items-center justify-between gap-3 border-t bg-background/50 p-4"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Monitor className="size-4" />
              <strong>{session.device ?? "Unknown device"}</strong>
              <span className="font-mono text-xs text-muted-foreground">
                #{session.id.slice(0, 8)}
              </span>
              <span
                className={
                  "rounded-md border bg-background px-2 py-0.5 text-xs " +
                  (session.verifiedAt ? "" : "text-warn-text")
                }
              >
                {session.verifiedAt ? "Signed in" : "Awaiting two-step sign-in"}
              </span>
            </div>
            {session.verifiedAt && (
              <p>
                Last interaction ·{" "}
                {when(session.lastInteractionAt ?? session.verifiedAt)}
              </p>
            )}
            <p>
              Last request ·{" "}
              {session.lastSeenAt
                ? when(session.lastSeenAt)
                : "Not recorded yet"}
            </p>
            <p className="text-xs text-muted-foreground">
              Started {when(session.createdAt)} · Maximum expiry{" "}
              {when(session.expiresAt)}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => choose({ row, session, action: "revoke" })}
          >
            End session
          </Button>
        </div>
      ))}
    </Card>
  );
}
export function InactivityCount() {
  const q = useQuery<{ total: number }>({
    queryKey: [path, "warnings"],
    queryFn: async () => (await apiRequest("GET", path + "/warnings")).json(),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 60000,
  });
  return (
    <span aria-live="polite">
      {q.data?.total ? (
        <span className="ml-1.5 rounded-md bg-destructive px-1.5 text-xs text-destructive-foreground">
          {q.data.total} due
        </span>
      ) : null}
    </span>
  );
}

export default function ModeratorSessions() {
  const [choice, setChoice] = useState<Selection>();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [status, setStatus] = useState("");
  const query = useQuery<SessionOverview>({
    queryKey: [path],
    queryFn: async () => (await apiRequest("GET", path)).json(),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 30000,
  });
  const rows = query.data?.items ?? [];
  const live = rows.flatMap((r) => r.sessions);
  const active = live.filter((s) => s.verifiedAt).length;
  const due = rows.filter((r) => r.warning).length;
  const filtered = rows
    .filter(
      (r) =>
        r.username.toLowerCase().includes(search.trim().toLowerCase()) &&
        (filter === "all" ||
          (filter === "active" && r.sessions.some((s) => s.verifiedAt)) ||
          (filter === "pending" && r.sessions.some((s) => !s.verifiedAt)) ||
          (filter === "warning" && r.warning) ||
          (filter === "suspended" && r.suspendedAt))
    )
    .sort(
      (a, b) =>
        Number(!!b.warning) - Number(!!a.warning) ||
        (a.warning && b.warning
          ? Date.parse(a.inactivityDeadline!) -
            Date.parse(b.inactivityDeadline!)
          : Number(!!b.sessions.length) - Number(!!a.sessions.length))
    );
  const history = filter === "history";
  return (
    <section className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Moderator sessions</h2>
        <Button
          variant="outline"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className="mr-2 size-4" />
          Refresh
        </Button>
      </div>
      {status && <p role="status">{status}</p>}
      {query.isError ? (
        <p role="alert">Unable to load sessions. Refresh to try again.</p>
      ) : !query.data ? (
        <p>Loading sessions…</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 sm:gap-4">
            {(
              [
                ["Signed in", active, Monitor],
                ["Pending", live.length - active, Clock],
                [
                  "Suspended",
                  rows.filter((r) => r.suspendedAt).length,
                  ShieldOff,
                ],
              ] as const
            ).map(([label, value, Icon]) => (
              <Card key={label} className="p-3 sm:p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  {label}
                  <Icon className="hidden size-4 sm:inline" />
                </div>
                <p className="mt-1 text-2xl font-semibold">{value}</p>
              </Card>
            ))}
          </div>
          {!history && (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="max-w-2xl space-y-1">
                <h3 className="font-semibold">
                  {due} due for suspension within {inactivityWarningDays} days
                </h3>
                <p className="text-muted-foreground">
                  Moderator access pauses after {inactivityDays} days without a
                  completed sign-in or panel interaction.
                </p>
                {query.data.warningMailEnabled ? (
                  <p className="text-xs text-muted-foreground">
                    Email reminders go out seven days and one day before
                    suspension.
                  </p>
                ) : (
                  <p className="text-xs text-warn-text">
                    Email reminders are off. Contact affected moderators
                    directly.
                  </p>
                )}
              </div>
              {due > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSearch("");
                    setFilter(filter === "warning" ? "all" : "warning");
                  }}
                >
                  {filter === "warning"
                    ? "Show all moderators"
                    : "Show due accounts"}
                </Button>
              )}
            </Card>
          )}
          <div className="flex flex-wrap gap-2">
            {!history && (
              <Input
                type="search"
                className="min-w-0 flex-1 basis-48"
                placeholder="Search by username"
                aria-label="Search moderator sessions"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            <select
              aria-label="Session view"
              value={filter}
              className="rounded-md border bg-background px-3 py-2"
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">All moderators</option>
              <option value="active">Signed in</option>
              <option value="pending">Pending sign-ins</option>
              <option value="warning">Due for suspension</option>
              <option value="suspended">Suspended</option>
              <option value="history">Recent actions</option>
            </select>
          </div>
          {history ? (
            <>
              <p className="text-muted-foreground">
                Latest 25 session and suspension actions
              </p>
              {!query.data.events.length && <p>No actions recorded.</p>}
              {query.data.events.map((event) => (
                <Card key={event.id} className="space-y-1 break-words p-4">
                  <h3 className="font-semibold">
                    {outcomes[event.action]} · {event.username}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {event.actor} · {when(event.at)} · {event.count} sessions
                    ended
                  </p>
                  <p>{event.reason}</p>
                </Card>
              ))}
            </>
          ) : (
            <>
              <p className="text-muted-foreground">
                Sessions end after 30 minutes without interaction. Last request
                includes background refreshes. Device names are estimates.
              </p>
              {!filtered.length && (
                <p>
                  {rows.length
                    ? "No matching moderators."
                    : "No moderator accounts."}
                </p>
              )}
              {filtered.map((row) => (
                <StaffCard
                  key={row.id}
                  row={row}
                  choose={setChoice}
                  mail={!!query.data?.warningMailEnabled}
                />
              ))}
            </>
          )}
        </>
      )}
      {choice && (
        <ConfirmSessionChange
          choice={choice}
          close={(msg) => {
            setChoice(undefined);
            setStatus(msg ?? "");
            void query.refetch();
          }}
        />
      )}
    </section>
  );
}
