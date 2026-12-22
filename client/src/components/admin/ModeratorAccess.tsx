import { useAccessAlerts } from "./AccessAlerts";
import SensitiveRequests from "./SensitiveRequests";
import TemporaryAccess, { TemporarySummary } from "./TemporaryAccess";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import {
  needsApproval,
  reviewNoticeDays,
  permissionKeys,
  permissionInfo,
  type Permission,
  type AccessRow,
} from "@shared/adminPermissions";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const path = "/api/admin/moderator-access";
const when = (date: string) => new Date(date).toLocaleString();
export function AccessReviewCount() {
  const { data: alerts } = useAccessAlerts();
  const q = useQuery<{ total: number; overdue: number }>({
    queryKey: [path, "reviews", "count"],
    queryFn: async () =>
      (await apiRequest("GET", path + "/reviews/count")).json(),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 60000,
  });
  return (
    <span aria-live="polite">
      {alerts?.total ? (
        <span className="ml-1.5 rounded-md bg-primary px-1.5 text-xs text-primary-foreground">
          {alerts.soon
            ? alerts.soon + " expiring soon"
            : alerts.total + " pending"}
        </span>
      ) : null}
      {alerts?.unread ? (
        <span className="ml-1.5 rounded-md bg-destructive px-1.5 text-xs text-destructive-foreground">
          {alerts.unread} rejected
        </span>
      ) : null}
      {q.data?.total ? (
        <span className="ml-1.5 rounded-md bg-destructive px-1.5 text-xs text-destructive-foreground">
          {q.data.overdue ? q.data.overdue + " overdue" : q.data.total + " due"}
        </span>
      ) : null}
    </span>
  );
}
function ReviewDates({ row }: { row: AccessRow }) {
  if (!row.dueAt) return null;
  return (
    <div className="space-y-1">
      <p
        className={
          row.reviewState === "overdue"
            ? "font-semibold text-destructive"
            : row.reviewState === "due"
            ? "font-semibold text-warn-text"
            : "text-muted-foreground"
        }
      >
        {row.reviewState === "overdue"
          ? "Review overdue · Access paused since "
          : "Review due "}
        {when(row.dueAt)}
      </p>
      {row.reviewedAt && (
        <p className="text-xs text-muted-foreground">
          Last reviewed by {row.reviewer ?? "former staff"} ·{" "}
          {when(row.reviewedAt)}
        </p>
      )}
    </div>
  );
}
function Editor({
  row,
  review,
  close,
}: {
  row: AccessRow;
  review: boolean;
  close: (status?: string) => void;
}) {
  const [selected, setSelected] = useState(row.permissions);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const added = selected.filter((key) => !row.permissions.includes(key));
  const sensitive = needsApproval(added);
  const removed = row.permissions.filter((key) => !selected.includes(key));
  function toggle(key: Permission) {
    const next = new Set(selected);
    if (next.has(key)) {
      next.delete(key);
      for (const item of permissionKeys)
        if (permissionInfo[item].requires === key) next.delete(item);
    } else {
      next.add(key);
      const required = permissionInfo[key].requires;
      if (required) next.add(required);
    }
    setSelected(permissionKeys.filter((p) => next.has(p)));
    setConfirmed(false);
  }
  const ready =
    (!sensitive || row.mayGrantTemporary) &&
    confirmed &&
    reason.trim().length >= 10 &&
    code.length === 6 &&
    (review || !!(added.length || removed.length));
  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(
        review ? "POST" : "PUT",
        path + "/" + row.id + (review ? "/review" : ""),
        {
          revision: row.revision,
          permissions: selected,
          reason: reason.trim(),
          code,
          confirmed,
        }
      );
      if (result.status === 202)
        return close(
          "Approval requested for " + row.username + ". Access is unchanged."
        );
      close(
        review
          ? "Quarterly review recorded for " +
              row.username +
              "." +
              (row.suspendedAt
                ? " Access remains suspended."
                : removed.length || row.reviewState === "overdue"
                ? " A fresh sign-in is required."
                : "")
          : "Access updated for " +
              row.username +
              ". Their admin sessions have ended."
      );
    } catch (err) {
      setError(
        err instanceof Error && /^(400|403|409|429): /.test(err.message)
          ? err.message.slice(5)
          : "Could not verify the change. Refresh the list and check access before trying again."
      );
      setCode("");
      setConfirmed(false);
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5 text-sm">
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => close()}
      >
        <ArrowLeft className="mr-2 size-4" />
        Moderators
      </Button>
      <div>
        <h2 className="break-all text-xl font-semibold">
          {review ? "Review access for" : "Access for"} {row.username}
        </h2>
        <ReviewDates row={row} />
        {!!row.temporary?.length && (
          <div className="mt-3 space-y-1">
            <TemporarySummary tools={row.temporary} />
            <p>
              Quarterly reviews cover permanent tools only. Removing a
              prerequisite also ends temporary tools that depend on it.
            </p>
            {!review && (
              <p>Selecting a temporary tool here makes it permanent.</p>
            )}
          </div>
        )}
        {review && (
          <p className="mt-2 max-w-2xl">
            Keep only the tools required for current duties. Dates show the
            latest matching audit entry in the past three months. Some reads
            leave no record. Check with the moderator before removing a tool.
          </p>
        )}
        {row.suspendedAt && (
          <p className="mt-2 font-medium text-warn-text">
            Access is suspended. Editing permissions will keep the suspension in
            place.
          </p>
        )}
        <p className="mt-1 text-muted-foreground">
          Selecting a tool also selects its prerequisites. Removing a
          prerequisite removes tools that depend on it.
        </p>
      </div>
      <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
        <legend className="sr-only">Moderator permissions</legend>
        {review && !row.permissions.length && (
          <p>No tools granted. This review covers panel sign-in only.</p>
        )}
        {(review ? row.permissions : permissionKeys).map((key) => {
          const item = permissionInfo[key],
            checked = selected.includes(key);
          return (
            <label
              key={key}
              className={
                "flex cursor-pointer items-start gap-3 rounded-xl border p-4 " +
                (checked ? "border-primary/50 bg-card" : "border-border")
              }
            >
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0 accent-primary"
                checked={checked}
                onChange={() => toggle(key)}
              />
              <span>
                <span className="block font-semibold">{item.name}</span>
                <span className="mt-1 block text-muted-foreground">
                  {item.detail}
                </span>
                {review && (
                  <span
                    className={
                      "mt-2 block text-xs " +
                      (row.recentActivity?.[key]
                        ? "text-muted-foreground"
                        : "font-medium text-warn-text")
                    }
                  >
                    {row.recentActivity?.[key]
                      ? "Last audited activity · " +
                        when(row.recentActivity[key]!)
                      : "No matching activity recorded"}
                  </span>
                )}
                {item.requires && (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Requires {permissionInfo[item.requires].name.toLowerCase()}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>
      <Card className="space-y-4 p-4">
        <h3 className="font-semibold">
          {review ? "Confirm continued access" : "Review changes"}
        </h3>
        {review && (
          <p>
            {selected.length
              ? "Keep " +
                selected.map((key) => permissionInfo[key].name).join(", ")
              : "Keep sign-in only"}
            . The next review is due in three months.
          </p>
        )}
        {!review && !added.length && !removed.length ? (
          <p className="text-muted-foreground">No changes selected.</p>
        ) : (
          <>
            {sensitive && (
              <p className="font-medium text-warn-text">
                {row.mayGrantTemporary
                  ? "Another super admin must approve the entire edit within 24 hours. Submit urgent removals separately."
                  : "Resolve any suspension, inactivity or overdue review before requesting sensitive access."}
              </p>
            )}
            {added.length > 0 && (
              <p>Grant {added.map((k) => permissionInfo[k].name).join(", ")}</p>
            )}
            {removed.length > 0 && (
              <p>
                Remove {removed.map((k) => permissionInfo[k].name).join(", ")}
              </p>
            )}
            {!selected.length && !!row.permissions.length && (
              <p className="font-medium">
                This removes access to all moderation tools. Sign-in and
                personal security settings remain available.
              </p>
            )}
            {removed.includes("bans") && (
              <p>
                Pending bulk bans and unban requests from this moderator will be
                cancelled. Emergency reviews stay open.
              </p>
            )}
            <label className="block">
              Reason for the audit record (10–500 characters)
              <Textarea
                className="mt-1"
                disabled={busy}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label className="block">
              Fresh authenticator code
              <Input
                className="mt-1 max-w-48 font-mono tracking-widest"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                disabled={busy}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <p className="text-muted-foreground">
              Use a new six-digit code from your own app. Each code works once.
            </p>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                disabled={busy}
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {review
                ? "I confirmed the selected access is needed for current duties." +
                  (removed.length
                    ? " This signs the moderator out on all devices."
                    : "")
                : sensitive
                ? "I reviewed these changes. Approval will sign the moderator out on all devices."
                : "I reviewed these changes and understand this signs the moderator out on all devices."}
            </label>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button disabled={busy || !ready} onClick={save}>
              {busy
                ? "Saving…"
                : review
                ? "Record quarterly review"
                : sensitive
                ? "Request approval"
                : "Save permissions"}
            </Button>
          </>
        )}
      </Card>
    </div>
  );
}
export default function ModeratorAccess({
  initialUnread = false,
}: { initialUnread?: boolean } = {}) {
  const [edit, setEdit] = useState<{
    row: AccessRow;
    review: boolean;
    temporary?: boolean;
  }>();
  const [filter, setFilter] = useState("all");
  const client = useQueryClient();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const query = useQuery<{ items: AccessRow[] }>({
    queryKey: [path],
    queryFn: async () => (await apiRequest("GET", path)).json(),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: edit ? false : 60000,
  });
  function close(msg?: string) {
    setEdit(undefined);
    setStatus(msg ?? "");
    void client.invalidateQueries({ queryKey: [path] });
    void client.invalidateQueries({
      queryKey: ["/api/admin/moderator-sessions"],
    });
  }
  if (edit)
    return edit.temporary ? (
      <TemporaryAccess row={edit.row} close={close} />
    ) : (
      <Editor row={edit.row} review={edit.review} close={close} />
    );
  const all = query.data?.items ?? [];
  const due = all.filter((r) => !r.suspendedAt && r.reviewState === "due");
  const overdue = all.filter(
    (r) => !r.suspendedAt && r.reviewState === "overdue"
  );
  const temporaryRows = all.filter((r) => r.temporary?.length);
  const rows = (
    filter === "all"
      ? all
      : filter === "temporary"
      ? temporaryRows
      : filter === "due"
      ? due
      : overdue
  ).filter((r) =>
    r.username.toLowerCase().includes(search.toLowerCase().trim())
  );
  return (
    <section className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Moderator access</h2>
        <Button
          variant="outline"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void client.invalidateQueries({ queryKey: [path] })}
        >
          Refresh
        </Button>
      </div>
      {status && <p role="status">{status}</p>}
      <SensitiveRequests finish={close} initialUnread={initialUnread} />
      <Card className="space-y-3 p-4">
        <h3 className="font-semibold">Quarterly access reviews</h3>
        <p className="max-w-2xl text-muted-foreground">
          Confirm or reduce each moderator’s permissions every three months.
          Access pauses at the deadline. Editing permissions alone does not
          renew access.
        </p>
        {query.data && !query.isError && (
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["all", "All moderators", all.length],
                ["overdue", "Overdue", overdue.length],
                ["temporary", "Temporary access", temporaryRows.length],
                ["due", "Due within " + reviewNoticeDays + " days", due.length],
              ] as const
            ).map(([key, label, count]) => (
              <Button
                key={key}
                size="sm"
                aria-pressed={filter === key}
                variant={filter === key ? "default" : "outline"}
                onClick={() => setFilter(key)}
              >
                {label} · {count}
              </Button>
            ))}
          </div>
        )}
      </Card>

      <Input
        type="search"
        className="max-w-sm"
        aria-label="Search moderators"
        placeholder="Search by username"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {query.isError ? (
        <p role="alert">Could not load access. Refresh to try again.</p>
      ) : query.isPending ? (
        <p>Loading moderators…</p>
      ) : !rows?.length ? (
        <p>
          {search || filter !== "all"
            ? "No matching moderators."
            : "No moderator accounts. Super admins manage their own sign-in under Security."}
        </p>
      ) : (
        rows.map((row) => (
          <Card key={row.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="break-all text-base font-semibold">
                  {row.username}
                </h3>
                {row.suspendedAt && (
                  <p className="text-warn-text">
                    Suspended · {when(row.suspendedAt)}
                  </p>
                )}
                <p className="mt-1 flex items-center gap-1.5 text-muted-foreground">
                  <ShieldCheck className="size-4" />
                  {row.enrolled
                    ? "Authenticator enrolled"
                    : "Enrollment required at sign-in"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(row.mayGrantTemporary || !!row.temporary?.length) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setEdit({ row, review: false, temporary: true })
                    }
                  >
                    Manage temporary access
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEdit({ row, review: false })}
                >
                  Edit access
                </Button>
                <Button
                  size="sm"
                  onClick={() => setEdit({ row, review: true })}
                >
                  Review access
                </Button>
              </div>
            </div>
            <ReviewDates row={row} />
            <TemporarySummary tools={row.temporary} />
            {!!row.temporary?.length && (
              <p className="text-xs font-medium">Permanent tools</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {row.permissions.length ? (
                row.permissions.map((key) => (
                  <span
                    key={key}
                    className="rounded-md border bg-background px-2 py-1 text-xs"
                  >
                    {permissionInfo[key].name}
                  </span>
                ))
              ) : (
                <span>No tools granted</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {row.lastLogin
                ? "Last sign-in " + when(row.lastLogin)
                : "No recorded sign-in"}{" "}
              ·{" "}
              {row.changedAt
                ? "Updated by " +
                  (row.changedBy ?? "former staff") +
                  " on " +
                  when(row.changedAt)
                : "No recorded permission changes"}
            </p>
          </Card>
        ))
      )}
    </section>
  );
}
