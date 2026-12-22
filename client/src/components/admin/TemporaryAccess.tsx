import { useState } from "react";
import { ArrowLeft, Clock } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import {
  needsApproval,
  permissionInfo,
  permissionKeys,
  maxTemporaryHours,
  type AccessRow,
  type Permission,
  type TemporaryGrant,
  type TemporaryTool,
} from "@shared/adminPermissions";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const when = (t: string | number) =>
  new Date(t).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const names = (tools: Permission[]) =>
  tools.map((key) => permissionInfo[key].name).join(", ");

export function TemporarySummary({ tools }: { tools: TemporaryTool[] }) {
  if (!tools?.length) return null;
  return (
    <div className="space-y-1 rounded-lg border bg-background p-3 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <Clock className="size-4" />
        Temporary access
      </p>
      {tools.map((g) => (
        <p key={g.permission}>
          {permissionInfo[g.permission].name} · Ends {when(g.expiresAt)}
        </p>
      ))}
    </div>
  );
}

export default function TemporaryAccess({
  row,
  close,
}: {
  row: AccessRow;
  close: (status?: string) => void;
}) {
  const [selected, select] = useState<Permission[]>([]);
  const [revoke, setRevoke] = useState<TemporaryGrant>();
  const [hours, setHours] = useState("8");
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const temporary = row.temporary ?? [];
  const available = permissionKeys.filter(
    (k) =>
      !row.permissions.includes(k) && !temporary.some((t) => t.permission === k)
  );
  const valid =
    Number.isInteger(Number(hours)) &&
    Number(hours) >= 1 &&
    Number(hours) <= maxTemporaryHours;
  const end = Date.now() + Number(hours) * 3600000;
  const limit = Date.parse(row.temporaryLimit);
  const until = Math.min(end, limit);
  const dependent = revoke
    ? temporary
        .filter(
          (t) => permissionInfo[t.permission].requires === revoke.permission
        )
        .map((t) => t.permission)
    : [];
  const short = selected.some((p) =>
    temporary.some(
      (t) =>
        t.permission === permissionInfo[p].requires &&
        Date.parse(t.expiresAt) < until
    )
  );
  const sensitive = !revoke && needsApproval(selected);
  const ready =
    confirmed &&
    code.length === 6 &&
    reason.trim().length >= 10 &&
    !busy &&
    (revoke ||
      (row.mayGrantTemporary &&
        valid &&
        selected.length > 0 &&
        until > Date.now() &&
        !short));
  function toggle(key: Permission) {
    const next = new Set(selected);
    if (next.has(key)) {
      next.delete(key);
      for (const item of selected)
        if (permissionInfo[item].requires === key) next.delete(item);
    } else {
      next.add(key);
      const needs = permissionInfo[key].requires;
      if (needs && available.includes(needs)) next.add(needs);
    }
    select(permissionKeys.filter((p) => next.has(p)));
    confirm(false);
  }
  function switchAction(item?: TemporaryGrant) {
    setRevoke(item);
    confirm(false);
    setReason("");
    setCode("");
    setError("");
  }
  async function save() {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(
        "POST",
        "/api/admin/moderator-access/" + row.id + "/temporary",
        {
          ...(revoke
            ? { action: "revoke", grantId: revoke.id }
            : { action: "grant", hours: Number(hours), permissions: selected }),
          revision: row.revision,
          reason: reason.trim(),
          code,
          confirmed,
        }
      );
      const data = await res.json();
      if (data.pending)
        return close(
          "Approval requested for " + row.username + ". Access is unchanged."
        );
      close(
        (revoke
          ? "Temporary access ended for " + row.username
          : "Temporary access granted to " +
            row.username +
            " until " +
            when(data.expiresAt)) + ". A fresh sign-in is required."
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to confirm the change. Refresh and try again."
      );
      setCode("");
      confirm(false);
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 text-sm">
      <Button
        disabled={busy}
        variant="outline"
        size="sm"
        onClick={() => close()}
      >
        <ArrowLeft className="mr-2 size-4" />
        Moderators
      </Button>
      <div>
        <h2 className="break-words text-xl font-semibold">
          Temporary access for {row.username}
        </h2>
        <p className="mt-1 text-muted-foreground">
          Permanent tools · {names(row.permissions) || "None"}
        </p>
      </div>
      {!!temporary.length && (
        <Card className="divide-y px-4">
          {temporary.map((g) => (
            <div
              key={g.id}
              className="flex flex-wrap items-center justify-between gap-2 py-3"
            >
              <div>
                <strong>{permissionInfo[g.permission].name}</strong> · Ends{" "}
                {when(g.expiresAt)}
                <p className="text-xs text-muted-foreground">
                  Granted by {g.grantedBy ?? "former staff"} ·{" "}
                  {when(g.grantedAt)}
                </p>
              </div>
              <Button
                disabled={busy}
                size="sm"
                variant="outline"
                onClick={() => switchAction(g)}
                aria-label={
                  "End " + permissionInfo[g.permission].name + " early"
                }
              >
                End early
              </Button>
            </div>
          ))}
        </Card>
      )}
      {revoke ? (
        <Card className="space-y-2 p-4">
          <h3 className="font-semibold">
            End {permissionInfo[revoke.permission].name} now?
          </h3>
          {!!dependent.length && (
            <p className="text-warn-text">
              Also ends {names(dependent)} because the prerequisite will be
              removed.
            </p>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => switchAction()}
          >
            Cancel revocation
          </Button>
        </Card>
      ) : !row.mayGrantTemporary ? (
        <p>
          Resolve any suspension, inactivity or overdue review before granting
          temporary access.
        </p>
      ) : !available.length ? (
        <p>All tools are already assigned.</p>
      ) : (
        <>
          <p>
            Select the tools needed for this assignment. Required tools are
            selected automatically.
          </p>
          <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
            <legend className="sr-only">Temporary tools</legend>
            {available.map((key) => (
              <label
                key={key}
                className={
                  "flex cursor-pointer items-start gap-3 rounded-xl border p-4 " +
                  (selected.includes(key)
                    ? "border-primary/50 bg-card"
                    : "border-border")
                }
              >
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0 accent-primary"
                  checked={selected.includes(key)}
                  onChange={() => toggle(key)}
                />
                <span>
                  <strong>{permissionInfo[key].name}</strong>
                  <span className="mt-1 block text-muted-foreground">
                    {permissionInfo[key].detail}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <Card className="space-y-2 p-4">
            <label className="block">
              Duration in hours (1–{maxTemporaryHours})
              <Input
                className="mt-1 max-w-40"
                type="number"
                min={1}
                max={maxTemporaryHours}
                step={1}
                value={hours}
                disabled={busy}
                onChange={(e) => {
                  setHours(e.target.value);
                  confirm(false);
                }}
              />
            </label>
            {valid && (
              <p>
                {limit < end
                  ? "Limited by the next review or inactivity deadline · "
                  : "Estimated end · "}
                {when(until)}
              </p>
            )}
            {short && (
              <p role="alert" className="text-warn-text">
                A required temporary tool expires earlier. Choose a shorter
                duration.
              </p>
            )}
          </Card>
        </>
      )}
      {(revoke || !!selected.length) && (
        <Card className="space-y-3 p-4">
          <h3 className="font-semibold">
            {revoke
              ? "End " + names([revoke.permission, ...dependent])
              : "Grant " + names(selected)}
          </h3>
          {sensitive && (
            <p className="font-medium text-warn-text">
              Another super admin must approve all selected tools within 24
              hours or before the end time, whichever comes first. The duration
              starts when you submit.
            </p>
          )}
          <label className="block">
            Reason for the audit record (10–500 characters)
            <Textarea
              disabled={busy}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <label className="block">
            Fresh authenticator code
            <Input
              className="mt-1 max-w-48"
              disabled={busy}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          <label className="flex items-start gap-2">
            <input
              className="mt-1"
              type="checkbox"
              disabled={busy}
              checked={confirmed}
              onChange={(e) => confirm(e.target.checked)}
            />
            {sensitive
              ? "I checked the tools. Approval will sign the moderator out on all devices."
              : "I checked the tools and understand this signs the moderator out on all devices."}
          </label>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button
            disabled={!ready}
            variant={revoke ? "destructive" : "default"}
            onClick={save}
          >
            {busy
              ? "Saving…"
              : revoke
              ? "End temporary access"
              : sensitive
              ? "Request approval"
              : "Grant temporary access"}
          </Button>
        </Card>
      )}
    </section>
  );
}
