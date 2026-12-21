import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  reviewerUnavailable,
  type FollowUpPage,
  type IncidentFollowUp,
  type ReviewPeriod,
  type ReviewQueue,
} from "@shared/incidentFollowUps";
import { reviewDuration, queueTitles } from "./reviewTime";
import { apiRequest } from "@/lib/queryClient";
import { FollowUpReviews } from "./FollowUpReviews";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Input } from "../ui/input";

const path = "/api/admin/lockdown/follow-ups";
const when = (value: string) => new Date(value).toLocaleString();
function localInput(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

type Editor =
  | { operation: "create" }
  | {
      operation: "update" | "complete" | "submit" | "review";
      task: IncidentFollowUp;
    };

function editorLabels(
  operation: Editor["operation"],
  decision?: "approve" | "changes"
) {
  switch (operation) {
    case "review":
      if (decision === "approve")
        return {
          confirm: "Approve and close",
          result: "Follow-up approved and closed.",
        };
      if (decision === "changes")
        return {
          confirm: "Confirm request for changes",
          result: "Changes requested.",
        };
      return { confirm: "Confirm review", result: "" };
    case "submit":
      return {
        confirm: "Confirm submission",
        result: "Submitted for independent review.",
      };
    case "complete":
      return { confirm: "Confirm completion", result: "Follow-up completed." };
    default:
      return { confirm: "Save follow-up", result: "Follow-up saved." };
  }
}

export default function IncidentFollowUps({
  incidentId,
  filter,
  onEditingChange,
}: {
  incidentId?: string;
  filter?: { queue: ReviewQueue; days?: ReviewPeriod };
  onEditingChange?: (editing: boolean) => void;
}) {
  const client = useQueryClient();
  const [offset, page] = useState(0);
  const [editing, setEditing] = useState<Editor>();
  const [note, setNote] = useState("");
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const [highRisk, setHighRisk] = useState(false);
  const [decision, setDecision] = useState<"approve" | "changes">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const query = useQuery<FollowUpPage>({
    queryKey: [path, incidentId, offset, filter],
    queryFn: async ({ signal }) => {
      const url =
        path +
        "?offset=" +
        offset +
        (incidentId ? "&incidentId=" + incidentId : "") +
        (filter ? "&queue=" + filter.queue : "") +
        (filter?.days ? "&days=" + filter.days : "");
      return (await apiRequest("GET", url, undefined, signal)).json();
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = query.data;
  const task =
    editing && editing.operation !== "create" ? editing.task : undefined;
  const assigning =
    editing?.operation === "create" || editing?.operation === "update";
  const reviewing = editing?.operation === "review";
  const submitting = editing?.operation === "submit";
  const checkCoverage = (assigning && highRisk) || submitting;
  const ownerId = submitting ? task?.ownerId : owner;
  const ownerEligible = data?.owners.some((o) => o.id === ownerId);
  // Only the owner can submit. The administrator creating the assignment
  // can still review it when they choose a different owner.
  const reviewers = Math.max(0, (data?.owners.length ?? 0) - 1);
  const uncovered = checkCoverage && reviewers === 0;
  const labels = editing && editorLabels(editing.operation, decision);
  const changedDeadline = !task || due !== localInput(task.dueAt);
  const ready =
    (!checkCoverage ||
      (ownerEligible && !query.isError && !query.isFetching)) &&
    note.trim().length >= 10 &&
    (!reviewing ||
      (task?.review?.canReview &&
        (decision === "changes" ||
          (decision === "approve" && task.ownerEligible)))) &&
    (!assigning ||
      ((!task ||
        highRisk !== !!task.highRisk ||
        note.trim() !== task.action ||
        owner !== task.ownerId ||
        changedDeadline) &&
        ownerEligible &&
        due &&
        (!changedDeadline || Date.parse(due) > Date.now())));
  function edit(next?: Editor) {
    setError("");
    setResult("");
    setEditing(next);
    onEditingChange?.(!!next);
    const updating = next?.operation === "update" ? next.task : undefined;
    setHighRisk(!!updating?.highRisk);
    setDecision(undefined);
    setOwner(updating?.ownerEligible ? updating.ownerId ?? "" : "");
    setNote(updating?.action ?? "");
    setDue(updating ? localInput(updating.dueAt) : "");
  }
  async function save() {
    if (!editing || !labels || busy || !ready) return;
    setBusy(true);
    setError("");
    const body = {
      operation: editing.operation,
      ...(uncovered && { acknowledgeNoReviewer: true }),
      ...(task ? { id: task.id, revision: task.revision } : { incidentId }),
      ...(reviewing
        ? {
            reviewId: task?.review?.id,
            decision,
            note: note.trim(),
            confirmed: true,
          }
        : !assigning
        ? { outcome: note.trim() }
        : {
            ...(highRisk ? { highRisk: true } : {}),
            action: note.trim(),
            ownerId: owner,
            dueAt:
              task && !changedDeadline
                ? task.dueAt
                : new Date(due).toISOString(),
          }),
    };
    try {
      await apiRequest("POST", path, body);
      edit();
      setResult(labels.result);
      page(0);
      await Promise.all([
        client.invalidateQueries({ queryKey: [path] }),
        client.invalidateQueries({
          queryKey: ["/api/admin/lockdown"],
          exact: true,
        }),
      ]);
    } catch (err) {
      if (
        err instanceof Error &&
        "code" in err &&
        err.code === reviewerUnavailable
      ) {
        // Coverage changed while the editor was open. No write occurred.
        // Keep all fields and require a fresh, deliberate action.
        setError(
          "Reviewer availability changed. Check the draft before continuing."
        );
        await query.refetch();
        return;
      }
      const msg = err instanceof Error ? err.message : "";
      if (msg.startsWith("409:")) {
        edit();
        await query.refetch();
      }
      setError(
        /^(400|409): /.test(msg)
          ? msg.slice(5)
          : "Could not confirm the change. Refresh the list before trying again."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="space-y-3 rounded-md border p-3 text-sm"
      aria-label="Incident follow-ups"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">
          {filter
            ? queueTitles[filter.queue]
            : incidentId
            ? "Corrective actions"
            : "Open incident follow-ups"}
        </h4>
        {!editing && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={query.isFetching || busy}
              onClick={() => {
                edit();
                void query.refetch();
                if (filter?.queue === "uncovered")
                  void client.invalidateQueries({
                    queryKey: ["/api/admin/lockdown"],
                    exact: true,
                  });
              }}
            >
              Refresh tasks
            </Button>
            {incidentId && data && !query.isError && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => edit({ operation: "create" })}
              >
                Add follow-up
              </Button>
            )}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result && <p role="status">{result}</p>}
      {query.isError && !(editing && data) ? (
        <p role="alert">Unable to load follow-ups. Refresh to retry.</p>
      ) : !data ? (
        <p role="status">Loading tasks…</p>
      ) : editing ? (
        <div className="space-y-3">
          {!assigning && task && (
            <p className="break-words font-medium">{task.action}</p>
          )}
          {task?.review && (
            <FollowUpReviews
              key={task.revision}
              path={path}
              task={task}
              editing
            />
          )}
          {reviewing && (
            <fieldset disabled={busy} className="space-y-1">
              <legend className="font-medium">Review decision</legend>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="decision"
                  checked={decision === "approve"}
                  disabled={!task?.ownerEligible}
                  onChange={() => setDecision("approve")}
                />{" "}
                Approve completion
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="decision"
                  checked={decision === "changes"}
                  onChange={() => setDecision("changes")}
                />{" "}
                Request changes
              </label>
            </fieldset>
          )}
          <label className="block">
            {reviewing
              ? "Review note"
              : assigning
              ? "Corrective action"
              : "Completion note"}{" "}
            (10–500 characters)
            <Textarea
              className="mt-1"
              maxLength={500}
              disabled={busy}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Keep credentials, private messages and personal details out of notes
            and actions.
          </p>
          {assigning && (
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={highRisk}
                    disabled={busy || task?.highRisk}
                    onChange={(e) => setHighRisk(e.target.checked)}
                  />{" "}
                  High risk
                </label>
                <p className="text-xs text-muted-foreground">
                  A second super admin must approve completion. This requirement
                  is permanent once saved.
                </p>
              </div>
              <label className="block min-w-0">
                Owner
                <select
                  className="mt-1 h-10 w-full rounded-md border bg-background px-2"
                  disabled={busy}
                  value={ownerEligible ? owner : ""}
                  onChange={(e) => setOwner(e.target.value)}
                >
                  <option value="">Choose a super admin</option>
                  {data.owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.username}
                      {o.mine ? " (you)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block min-w-0">
                Deadline (local time)
                <Input
                  className="mt-1 block min-w-0"
                  type="datetime-local"
                  value={due}
                  disabled={busy}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
              {due && changedDeadline && Date.parse(due) <= Date.now() && (
                <p className="text-destructive">Choose a future deadline.</p>
              )}
            </div>
          )}
          {checkCoverage && (
            <section
              aria-label="Reviewer availability"
              className="space-y-2 rounded-md border bg-muted p-3"
            >
              <div role="status" className="space-y-1">
                {query.isFetching ? (
                  <p>Checking reviewer availability…</p>
                ) : query.isError ? (
                  <p>
                    Could not check reviewer availability. Your draft is still
                    here. Recheck before continuing.
                  </p>
                ) : ownerId && !ownerEligible ? (
                  <p>
                    {submitting
                      ? "You are no longer eligible to submit this task. Cancel and refresh the task list."
                      : "The previous owner is no longer eligible. Choose another owner."}
                  </p>
                ) : uncovered ? (
                  <>
                    <p className="font-semibold text-destructive">
                      No independent reviewer is eligible
                    </p>
                    <p>
                      The owner cannot approve their own work. This task will
                      stay open until another super admin can review it.
                    </p>
                    {submitting && (
                      <p>
                        Submitting also pauses edits and reassignment until
                        review.
                      </p>
                    )}
                    <p>
                      Ask the server operator to arrange a second authorized
                      super admin with two-step sign-in, then recheck
                      availability.
                    </p>
                  </>
                ) : (
                  <p>
                    {reviewers} eligible independent{" "}
                    {reviewers === 1 ? "reviewer" : "reviewers"} excluding the
                    owner. Reviewers can be offline.
                  </p>
                )}
              </div>
              <Button
                size="sm"
                type="button"
                variant="outline"
                disabled={busy || query.isFetching}
                onClick={() => {
                  setError("");
                  void query.refetch();
                }}
              >
                Recheck availability
              </Button>
            </section>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || !ready}
              onClick={() => void save()}
            >
              {busy
                ? "Saving…"
                : uncovered && !query.isError && !query.isFetching
                ? submitting
                  ? "Submit and wait for review"
                  : "Save without a reviewer"
                : labels?.confirm}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => edit()}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          {!data.items.length && (
            <p className="text-muted-foreground">
              {filter
                ? "No matching tasks on this page."
                : incidentId
                ? "No follow-ups on this page."
                : "No open follow-ups on this page."}
            </p>
          )}
          <ul className="divide-y">
            {data.items.map((t) => (
              <li key={t.id} className="space-y-1 break-words py-3">
                {!incidentId && (
                  <p className="text-xs text-muted-foreground">
                    Lockdown started {when(t.incidentAt)}
                  </p>
                )}
                <p className="whitespace-pre-wrap font-medium">{t.action}</p>
                {t.eligibleReviewers != null && (
                  <p className="font-medium text-warn-text">
                    {!t.ownerEligible
                      ? t.review?.decision === null
                        ? "Owner unavailable. Return the submission for reassignment."
                        : "Choose an eligible owner, then recheck coverage."
                      : t.eligibleReviewers === 0
                      ? "No independent reviewer available for submission."
                      : "Only one independent reviewer. No backup available."}
                  </p>
                )}
                {t.reviewSeconds != null && (
                  <p className="font-semibold">
                    {filter?.queue === "slowApprovals"
                      ? "Approved after "
                      : "Waiting for "}
                    {reviewDuration(t.reviewSeconds)}
                  </p>
                )}
                {t.changeRequests != null && (
                  <p className="font-semibold">
                    {t.changeRequests} requests for changes in {filter?.days}{" "}
                    days
                  </p>
                )}
                {t.highRisk && (
                  <p className="text-xs font-semibold">
                    High risk
                    {!t.completedAt && " · Independent review required"}
                  </p>
                )}
                <p>
                  Owner · {t.owner ?? "Former staff"}
                  {t.mine ? " (you)" : ""}
                </p>
                {!t.completedAt && !t.ownerEligible && (
                  <p className="font-medium text-destructive">
                    Needs reassignment
                  </p>
                )}
                <p
                  className={
                    t.overdue
                      ? "text-destructive font-semibold"
                      : "text-muted-foreground"
                  }
                >
                  {t.overdue ? "Overdue since " : "Due "}
                  {when(t.dueAt)}
                </p>
                <FollowUpReviews key={t.revision} path={path} task={t} />
                {t.completedAt ? (
                  !t.review && (
                    <div className="rounded-md bg-muted p-2">
                      <p>
                        Completed by {t.completedBy ?? "former staff"} ·{" "}
                        {when(t.completedAt)}
                      </p>
                      <p className="whitespace-pre-wrap">{t.outcome}</p>
                    </div>
                  )
                ) : t.review?.decision === null ? (
                  t.review.withoutReviewer ? (
                    <p className="font-medium text-destructive">
                      Another eligible super admin is needed to review this
                      submission.
                    </p>
                  ) : t.review.canReview ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => edit({ operation: "review", task: t })}
                    >
                      Review completion
                    </Button>
                  ) : null
                ) : (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => edit({ operation: "update", task: t })}
                    >
                      Edit follow-up
                    </Button>
                    {t.mine && t.ownerEligible && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          edit({
                            operation: t.highRisk ? "submit" : "complete",
                            task: t,
                          })
                        }
                      >
                        {t.highRisk ? "Submit for review" : "Mark complete"}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {offset > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  edit();
                  page(offset - 10);
                }}
              >
                Previous tasks
              </Button>
            )}
            {data.more && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  edit();
                  page(offset + 10);
                }}
              >
                More tasks
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
