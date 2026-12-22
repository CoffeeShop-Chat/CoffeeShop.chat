import {
  correctionLabels,
  type QualityDetail,
  type QualityItem,
} from "@shared/qualityReview";

const localTime = (at: string) =>
  new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function Deadline({
  task,
}: {
  task: NonNullable<QualityItem["followUp"]>;
}) {
  return (
    <span className="block text-sm">
      <span className="font-medium">
        {task.mine ? "Assigned to you" : task.owner ?? "Unassigned"}
      </span>
      {" · "}
      <span
        className={
          task.overdue
            ? "font-semibold text-destructive"
            : "text-muted-foreground"
        }
      >
        {task.overdue ? "Overdue" : "Due"} · {localTime(task.dueAt)}
      </span>
    </span>
  );
}

export function CorrectionSummary({ row }: { row: QualityDetail }) {
  const task = row.correction;
  if (!task) return null;
  const owner = task.mine ? "You" : task.owner ?? "Unassigned";
  const heading = task.outdated
    ? "Pause this correction"
    : task.kind
    ? correctionLabels[task.kind]
    : "Choose a correction type and owner";
  return (
    <section className="rounded-lg border p-4 text-sm space-y-3">
      <h3 className="font-semibold">{heading}</h3>
      {row.task && (
        <div>
          <strong>{row.task.username}</strong>
          <p className="whitespace-pre-wrap break-words">
            {row.task.instruction}
          </p>
        </div>
      )}
      {task.postId && <p className="break-all">Post ID · {task.postId}</p>}
      {task.verifiedAt ? (
        <p>
          Owner · {owner} ·{" "}
          {task.overdue ? "Verified after deadline" : "Verified on time"}
        </p>
      ) : (
        <Deadline task={task} />
      )}
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Approved by</dt>
          <dd>{task.approvedBy ?? "Unknown"}</dd>
          <dd>{localTime(task.approvedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Performed by</dt>
          <dd>
            {task.executedAt
              ? task.executedBy ?? "Former staff"
              : "Awaiting action"}
          </dd>
          {task.executedAt && <dd>{localTime(task.executedAt)}</dd>}
        </div>
        <div>
          <dt className="text-muted-foreground">Verified by</dt>
          <dd>
            {task.verifiedAt
              ? task.verifiedBy ?? "Former staff"
              : "Awaiting verification"}
          </dd>
          {task.verifiedAt && <dd>{localTime(task.verifiedAt)}</dd>}
        </div>
      </dl>
      {task.addendum && (
        <p className="whitespace-pre-wrap break-words border-l-2 pl-3">
          {task.addendum}
        </p>
      )}
      {!task.verifiedAt && (
        <p role="status" className="rounded-md bg-muted p-3">
          {task.outdated
            ? "The account or post has changed. Do not act on the old instructions. A super admin must reassess this approval."
            : task.matches
            ? "The recorded action matches the approval. A super admin can now verify completion."
            : task.executedAt
            ? "The current state no longer matches the action. A super admin must review the change."
            : !task.kind
            ? "This older approval needs an assignment before it can be verified."
            : task.kind === "addendum"
            ? "The owner must save a case note here. This cannot verify an account change."
            : task.kind === "lift"
            ? "Check the original penalty in Users before lifting it. Expiry alone cannot verify this correction."
            : task.kind === "remove"
            ? "The owner must remove the specified post in Posts. Reopen this review afterward."
            : "The owner must use Users to apply the exact approved penalty. Reopen this review afterward."}
        </p>
      )}
    </section>
  );
}
