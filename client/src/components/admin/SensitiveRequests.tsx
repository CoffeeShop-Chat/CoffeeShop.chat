import { useAccessAlerts } from "./AccessAlerts";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  type AccessRequest,
  permissionInfo,
  type Permission,
} from "@shared/adminPermissions";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const path = "/api/admin/moderator-access";
const when = (date: string) => new Date(date).toLocaleString();
const names = (keys: Permission[]) =>
  keys.map((key) => permissionInfo[key].name).join(", ");
const actions = {
  approved: "Approve",
  rejected: "Reject",
  withdrawn: "Withdraw",
} as const;
const confirmationLabels = {
  approved: "Confirm approval",
  rejected: "Confirm rejection",
  withdrawn: "Confirm withdrawal",
};
type Decision = keyof typeof actions;
type Finish = (message: string) => void;

function RequestRow({ item, finish }: { item: AccessRequest; finish: Finish }) {
  const [decision, choose] = useState<Decision>();
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const added = item.permissions.filter((k) => !item.previous.includes(k));
  const removed = item.hours
    ? []
    : item.previous.filter((k) => !item.permissions.includes(k));
  const ready =
    confirmed &&
    reason.trim().length >= 10 &&
    code.length === 6 &&
    Date.parse(item.expiresAt) > Date.now();
  async function markRead() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest("POST", path + "/requests/" + item.id + "/read", {});
      finish(
        "Rejection marked as read. The decision remains in request history."
      );
    } catch {
      setBusy(false);
      setError("Could not mark this rejection as read. Refresh and try again.");
    }
  }
  async function submit() {
    if (!ready || !decision || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest("POST", path + "/requests/" + item.id + "/decision", {
        decision,
        reason: reason.trim(),
        code,
        confirmed,
      });
      setCode("");
      confirm(false);
      finish(
        "Request for " +
          item.username +
          " " +
          decision +
          "." +
          (decision === "approved"
            ? " The moderator must sign in again."
            : " Access is unchanged.")
      );
    } catch (err) {
      setError(
        err instanceof Error && /^(400|403|409|429): /.test(err.message)
          ? err.message.slice(5)
          : "Could not confirm the decision. Refresh and check the request history."
      );
      setCode("");
      confirm(false);
      setBusy(false);
    }
  }
  return (
    <article className="space-y-2 break-words py-4 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h4 className="font-semibold">
          {item.username} ·{" "}
          {item.grantUntil
            ? "Temporary until " + when(item.grantUntil)
            : "Permanent"}
        </h4>
        {item.state === "pending" ? (
          <span className="text-xs font-medium text-warn-text">
            {item.expiringSoon && <strong>Expiring soon · </strong>}
            {item.own ? "Expires" : "Decide by"} {when(item.expiresAt)}
          </span>
        ) : (
          <strong className="capitalize">{item.state}</strong>
        )}
      </div>
      <p className="text-muted-foreground">
        Requested by {item.requester ?? "former staff"} ·{" "}
        {when(item.requestedAt)}
      </p>
      <p className="whitespace-pre-wrap rounded-md bg-muted p-3">
        {item.reason}
      </p>
      <p>
        <strong>Grant</strong> {names(added)}
      </p>
      {!!removed.length && (
        <p>
          <strong>Remove</strong> {names(removed)}
        </p>
      )}
      <p className="text-muted-foreground">
        Permanent tools at submission · {names(item.previous) || "None"}
      </p>
      {item.decidedAt && (
        <p>
          Decision by {item.reviewer ?? "former staff"} · {when(item.decidedAt)}
          <br />
          {item.decisionReason}
        </p>
      )}
      {item.unread && item.own && item.state === "rejected" && (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={markRead}
          >
            {busy ? "Updating…" : "Mark as read"}
          </Button>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </>
      )}
      {item.state === "stale" && (
        <p>
          Access or eligibility changed. Review current permissions before
          submitting again.
        </p>
      )}
      {item.state === "pending" &&
        (decision ? (
          <fieldset disabled={busy} className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 font-semibold">
              {actions[decision]} request for {item.username}?
            </legend>
            <label className="block">
              Decision reason (10–500 characters)
              <Textarea
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label className="block">
              Fresh authenticator code
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                className="max-w-48"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <label className="flex items-start gap-2">
              <input
                className="mt-1"
                type="checkbox"
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />
              {decision === "approved"
                ? "I reviewed all changes and understand this signs the moderator out on all devices."
                : "I confirm this decision leaves access unchanged."}
            </label>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!ready || busy} onClick={submit}>
                {busy ? "Saving…" : confirmationLabels[decision]}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  choose(undefined);
                  confirm(false);
                  setCode("");
                  setReason("");
                  setError("");
                }}
              >
                Cancel
              </Button>
            </div>
          </fieldset>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {item.own ? (
              <>
                <span className="text-muted-foreground">
                  Waiting for another super admin.
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => choose("withdrawn")}
                >
                  Withdraw
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" onClick={() => choose("approved")}>
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => choose("rejected")}
                >
                  Reject
                </Button>
              </>
            )}
          </div>
        ))}
    </article>
  );
}

export default function SensitiveRequests({
  finish,
  initialUnread,
}: {
  finish: Finish;
  initialUnread: boolean;
}) {
  const [view, setView] = useState<"pending" | "history" | "unread">(
    initialUnread ? "unread" : "pending"
  );
  const [offset, setOffset] = useState(0);
  const alerts = useAccessAlerts();
  const history = view === "history",
    unread = view === "unread";
  const q = useQuery<{ requests: AccessRequest[]; more: boolean }>({
    queryKey: [path, "requests", view, offset],
    queryFn: async () =>
      (
        await apiRequest(
          "GET",
          path +
            "/requests?" +
            (unread ? "unread=true" : "history=" + history) +
            "&offset=" +
            offset
        )
      ).json(),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: 30000,
  });
  const rows = q.data?.requests ?? [];
  return (
    <Card className="space-y-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {unread
            ? "Unread rejections"
            : history
            ? "Access request history"
            : "Sensitive access requests"}
        </h3>
        <div className="flex flex-wrap gap-2">
          {!unread && !!alerts.data?.unread && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setView("unread");
                setOffset(0);
              }}
            >
              Unread rejections · {alerts.data.unread}
            </Button>
          )}
          {view !== "pending" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setView("pending");
                setOffset(0);
              }}
            >
              Pending requests
            </Button>
          )}
          {!history && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setView("history");
                setOffset(0);
              }}
            >
              Request history
            </Button>
          )}
        </div>
      </div>
      {alerts.isError ? (
        <p role="status">
          Could not load alerts. Check request history for decisions.
        </p>
      ) : alerts.data?.mailEnabled === false ? (
        <p className="text-xs text-muted-foreground">
          Email alerts are off. Check this panel for new requests and decisions.
        </p>
      ) : null}
      {q.isError ? (
        <p role="alert">Could not load requests. Refresh to try again.</p>
      ) : q.isPending ? (
        <p>Loading requests…</p>
      ) : rows.length ? (
        <div className="divide-y">
          {rows.map((item) => (
            <RequestRow
              key={item.id}
              item={item}
              finish={(message) => {
                setOffset(0);
                finish(message);
              }}
            />
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">
          {unread && !offset
            ? "No unread rejections."
            : history || offset
            ? "No requests on this page."
            : "No pending requests. Account deletion and server management require approval from a second super admin."}
        </p>
      )}
      {(offset > 0 || q.data?.more) && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!offset}
            onClick={() => setOffset(offset - 20)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!q.data?.more}
            onClick={() => setOffset(offset + 20)}
          >
            Next
          </Button>
        </div>
      )}
    </Card>
  );
}
