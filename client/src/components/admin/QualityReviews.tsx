import { CorrectionSummary, Deadline } from "./CorrectionSummary";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import {
  choicesFor,
  correctionLabels,
  qualityLabels,
  qualityReasons,
  qualityStages,
  qualityStageLabels,
  type QualityStage,
  type QualityItem,
  type QualityPage,
  type QualityDetail,
  type QualityAction,
} from "@shared/qualityReview";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Textarea } from "../ui/textarea";
import { RiskTimeline } from "./RiskTimeline";

const path = "/api/admin/quality-reviews";
const resolutions: Record<string, string> = {
  keep: "Keep original review finding",
  approve: "Approve a manual correction",
  inconclusive: "Close as inconclusive",
  complete: "Verify and close",
  withdraw: "Withdraw approval and return to review",
  reassign: "Assign or change owner",
  addendum: "Save case note",
};
const noCache = { gcTime: 0, retry: false, staleTime: 0 } as const;
const outcomes: Record<string, string> = {
  keep: "Original finding upheld",
  approve: "Manual correction approved",
  inconclusive: "Closed as inconclusive",
};
const title = (row: QualityItem) =>
  (row.kind === "post" ? "Post" : "Account") + " review #" + row.id.slice(0, 8);

export function QualityAlert({
  onOpen,
}: {
  onOpen: (stage: QualityStage) => void;
}) {
  const query = useQuery({
    ...noCache,
    queryKey: [path, "alerts"],
    refetchInterval: 30000,
    queryFn: async () =>
      (await apiRequest("GET", path + "/alerts")).json() as Promise<{
        escalated: number;
        approved: number;
        blocked: number;
        overdue: number;
        unassigned: number;
      }>,
  });
  const counts = query.data;
  if (query.isError)
    return (
      <p role="status" className="mb-3 text-sm">
        Unable to check quality alerts. Refresh this page to retry.
      </p>
    );
  if (!counts || (!counts.escalated && !counts.approved && !counts.blocked))
    return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-2 p-4">
      <h2 className="mr-auto font-medium">Quality reviews needing attention</h2>
      {counts.overdue > 0 && (
        <Button
          size="sm"
          variant="destructive"
          onClick={() => onOpen("approved")}
        >
          Overdue corrections · {counts.overdue}
        </Button>
      )}
      {counts.unassigned > 0 && (
        <p className="w-full text-sm">
          Corrections needing an owner · {counts.unassigned}
        </p>
      )}
      {counts.blocked > 0 && (
        <p className="w-full text-sm">
          No eligible independent reviewer for {counts.blocked}{" "}
          {counts.blocked === 1 ? "case" : "cases"}. Another staff member is
          needed.
        </p>
      )}
      {counts.escalated > 0 && (
        <Button size="sm" onClick={() => onOpen("escalated")}>
          Super admin review · {counts.escalated}
        </Button>
      )}
      {counts.approved > 0 && (
        <Button size="sm" variant="outline" onClick={() => onOpen("approved")}>
          Approved follow-up · {counts.approved}
        </Button>
      )}
    </Card>
  );
}

function Findings({
  result,
}: {
  result: NonNullable<QualityDetail["result"]>;
}) {
  return (
    <section className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
      <h3 className="font-semibold">{qualityReasons[result.selection]}</h3>
      {result.selection === "lifted" && (
        <p>
          This penalty was lifted. Check current access before considering any
          follow-up.
        </p>
      )}
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Original decision</dt>
          <dd className="font-semibold">{qualityLabels[result.original]}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Independent assessment</dt>
          <dd className="font-semibold">{qualityLabels[result.assessment]}</dd>
        </div>
      </dl>
      <p className="whitespace-pre-wrap break-words">{result.rationale}</p>
      {result.account && (
        <div className="flex flex-wrap items-center gap-3">
          <strong>{result.account.username}</strong>
          <RiskTimeline
            userId={result.account.id}
            username={result.account.username}
            currentCase={result.reportId ?? undefined}
          />
        </div>
      )}
      {result.priorResolution && (
        <div className="border-t pt-2">
          <h4 className="font-medium">
            Before the reversal · {outcomes[result.priorResolution.resolution]}
          </h4>
          <p className="whitespace-pre-wrap break-words">
            {result.priorResolution.instruction}
          </p>
          <p className="whitespace-pre-wrap break-words">
            {result.priorResolution.completion}
          </p>
        </div>
      )}
      {result.resolution && (
        <div className="border-t pt-2">
          <h4 className="font-medium">{outcomes[result.resolution]}</h4>
          <p className="whitespace-pre-wrap break-words">
            {result.instruction}
          </p>
        </div>
      )}
      {result.completion && (
        <div>
          <h4 className="font-medium">Follow-up recorded</h4>
          <p className="whitespace-pre-wrap break-words">{result.completion}</p>
        </div>
      )}
    </section>
  );
}

export function AssignedAlert({ onOpen }: { onOpen: () => void }) {
  const { data, isError } = useQuery({
    ...noCache,
    queryKey: [path, false, "approved", 0],
    refetchInterval: 30000,
    queryFn: async () =>
      (
        await apiRequest("GET", path + "?stage=approved&offset=0")
      ).json() as Promise<QualityPage>,
  });
  if (isError || !data?.counts?.approved) return null;
  return (
    <Button variant="outline" className="mb-4" onClick={onOpen}>
      Your corrections · {data.counts.approved}
    </Button>
  );
}

type Receipt = {
  resolution?: string;
  stage: QualityStage;
  original?: QualityAction;
  selection?: keyof typeof qualityReasons;
};
function ReviewForm({
  item,
  close,
}: {
  item: QualityItem;
  close: (message?: string) => void;
}) {
  const [choice, select] = useState("");
  const [ownerId, assign] = useState("");
  const [kind, configure] = useState("");
  const [note, write] = useState("");
  const [confirmed, confirm] = useState(false);
  const url = path + "/" + item.id;
  const blind = item.stage === "pending";
  const follow = item.stage === "approved";
  const query = useQuery({
    ...noCache,
    queryKey: [path, item.id, item.stage],
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () =>
      (await apiRequest("GET", url)).json() as Promise<QualityDetail>,
  });
  const row = query.data;
  const task = row?.correction;
  const assigning = choice === "approve" || choice === "reassign";
  const needsKind = assigning && !task?.kind;
  const followChoices: string[] = [];
  if (task?.kind === "addendum" && task.mine && !task.executedAt)
    followChoices.push("addendum");
  if (row?.result && follow) {
    if (task?.matches) followChoices.push("complete");
    if (!task?.executedAt && !task?.outdated) followChoices.push("reassign");
    followChoices.push("withdraw");
  }
  const save = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async () =>
      (
        await apiRequest(
          "POST",
          url + (blind ? "/assessment" : "/resolution"),
          {
            viewId: row!.viewId,
            confirmed,
            note: note.trim(),
            ...(blind
              ? { assessment: choice }
              : {
                  resolution: choice,
                  ...(assigning ? { ownerId } : {}),
                  ...(needsKind ? { kind } : {}),
                }),
          }
        )
      ).json() as Promise<Receipt>,
    onSuccess: (receipt) => {
      if (receipt.resolution === "withdraw")
        return close(
          "Approval withdrawn. The case needs a new super admin decision."
        );
      if (receipt.resolution === "addendum")
        return close("Case note saved. A super admin can now verify it.");
      if (receipt.resolution === "reassign")
        return close(
          "Assignment updated. The original deadline still applies."
        );
      if (receipt.resolution === "complete")
        return close("Correction verified and closed.");
      if (receipt.original && receipt.selection) {
        close(
          "Original decision · " +
            qualityLabels[receipt.original] +
            ". Selected for review · " +
            qualityReasons[receipt.selection] +
            ". " +
            (receipt.stage === "escalated"
              ? "Sent to a super admin."
              : "Assessments match. Review closed.")
        );
      } else
        close(
          receipt.stage === "approved"
            ? "Correction assigned. Verification is due within 24 hours."
            : "Review closed. No account changes were made here."
        );
    },
  });
  const ready =
    !!choice &&
    (!assigning || !!ownerId) &&
    (!needsKind || !!kind) &&
    confirmed &&
    /[\p{L}\p{N}]/u.test(note) &&
    !save.isPending;
  return (
    <Card className="space-y-4 p-4 sm:p-6">
      <Button
        variant="outline"
        size="sm"
        disabled={save.isPending}
        onClick={() => close()}
      >
        Back to reviews
      </Button>
      <h2 className="font-display text-xl">{title(item)}</h2>
      {query.isLoading ? (
        <p role="status">Opening evidence…</p>
      ) : !row || query.isError || row.stage !== item.stage ? (
        <p role="alert">
          Review unavailable or already handled. Return to the queue and
          refresh.
        </p>
      ) : (
        <>
          {row.result && <Findings result={row.result} />}
          <CorrectionSummary row={row} />
          {!!row.changes?.length && (
            <details className="rounded-md border p-3 text-sm">
              <summary className="cursor-pointer font-medium">
                Assignment and withdrawal history · {row.changes.length}
              </summary>
              {row.changes.map((entry, i) => (
                <div className="mt-3 break-words border-t pt-2" key={i}>
                  <p>
                    {entry.actor ?? "Former staff"} ·{" "}
                    {new Date(entry.at).toLocaleString()}
                  </p>
                  <p className="font-medium">
                    {entry.event === "withdraw"
                      ? "Approval withdrawn"
                      : "Assigned to " + (entry.owner ?? "Former staff")}
                  </p>
                  {entry.instruction && (
                    <p>Previous instruction · {entry.instruction}</p>
                  )}
                  <p>{entry.note}</p>
                </div>
              ))}
            </details>
          )}
          {blind && (
            <p className="text-sm">
              Assess this case independently. The original decision and
              selection reason appear only after submission.
            </p>
          )}
          {!row.task && (
            <>
              <div className="space-y-2 text-sm">
                <h3 className="font-semibold">Reported concern</h3>
                <p className="break-words">
                  {row.reasons.join(" · ") || "No report linked"}
                </p>
                {row.comment && (
                  <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-3">
                    {row.comment}
                  </blockquote>
                )}
              </div>
              <section className="space-y-2 text-sm">
                <h3 className="font-semibold">
                  Retained evidence · {row.evidence.length}
                </h3>
                {row.evidence.length === 0 && (
                  <p>
                    No snapshot is available.{" "}
                    {blind &&
                      "Choose insufficient evidence if the concern cannot be verified."}
                  </p>
                )}
                <ol className="max-h-96 space-y-2 overflow-y-auto">
                  {row.evidence.map((entry, i) => (
                    <li key={i} className="rounded-md border p-3">
                      <p className="mb-1 text-xs font-semibold text-muted-foreground">
                        {entry.subject
                          ? "Reported account"
                          : "Other participant"}{" "}
                        · {entry.type}
                      </p>
                      <p dir="auto" className="whitespace-pre-wrap break-words">
                        {entry.content}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>
            </>
          )}
          {row.stage !== "closed" && (!follow || followChoices.length > 0) && (
            <form
              className="space-y-4 border-t pt-4 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                if (ready) save.mutate();
              }}
            >
              <label className="grid max-w-lg gap-2 font-medium">
                {blind
                  ? "Your independent assessment"
                  : follow
                  ? "Follow-up action"
                  : "Super admin decision"}
                <select
                  className="min-w-0 rounded-md border bg-background p-2 font-normal"
                  value={choice}
                  required
                  onChange={(e) => {
                    select(e.target.value);
                    assign("");
                    configure("");
                    write("");
                    confirm(false);
                  }}
                >
                  <option value="">Choose a decision</option>
                  {blind
                    ? choicesFor(
                        row.kind,
                        !!(
                          row.evidence.length ||
                          row.reasons.length ||
                          row.comment
                        )
                      ).map((key) => (
                        <option key={key} value={key}>
                          {qualityLabels[key]}
                        </option>
                      ))
                    : (follow
                        ? followChoices
                        : ["keep", "approve", "inconclusive"]
                      ).map((key) => (
                        <option key={key} value={key}>
                          {resolutions[key]}
                        </option>
                      ))}
                </select>
              </label>
              {needsKind && (
                <label className="grid max-w-lg gap-2 font-medium">
                  Authorized correction
                  <select
                    required
                    className="min-w-0 rounded-md border bg-background p-2 font-normal"
                    value={kind}
                    onChange={(e) => {
                      configure(e.target.value);
                      assign("");
                      confirm(false);
                    }}
                  >
                    <option value="">Choose the exact action</option>
                    {row.options?.map((k) => (
                      <option key={k} value={k}>
                        {correctionLabels[k]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {assigning && (
                <label className="grid max-w-lg gap-2 font-medium">
                  Correction owner
                  <select
                    required
                    className="min-w-0 rounded-md border bg-background p-2 font-normal"
                    value={ownerId}
                    onChange={(e) => {
                      assign(e.target.value);
                      confirm(false);
                    }}
                  >
                    <option value="">Choose a staff member</option>
                    {row.owners
                      ?.filter((o) => o.id !== task?.ownerId && (o.canBan!==false || !["ban","suspend","lift"].includes(kind || task?.kind || "")))
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.username}
                        </option>
                      ))}
                  </select>
                  <span className="font-normal text-muted-foreground">
                    {choice === "approve"
                      ? "Verification is due 24 hours after approval."
                      : "The deadline stays the same."}
                  </span>
                </label>
              )}
              <label className="grid gap-2 font-medium">
                {choice === "complete"
                  ? "What did you verify?"
                  : choice === "withdraw"
                  ? "Why must the approval be withdrawn?"
                  : choice === "addendum"
                  ? "Case note"
                  : choice === "reassign"
                  ? "Why change this assignment?"
                  : choice === "approve"
                  ? "What correction do you authorize and why?"
                  : "Explain your decision"}
                <Textarea
                  rows={3}
                  maxLength={500}
                  required
                  value={note}
                  onChange={(e) => {
                    write(e.target.value);
                    confirm(false);
                  }}
                  placeholder="Keep names and message text out of your notes."
                />
              </label>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {follow
                  ? "I confirm this follow-up action."
                  : "I reviewed the available evidence and confirm my decision."}
              </label>
              <p className="text-muted-foreground">
                Submitting records this review only. Account access and staff
                permissions stay unchanged.
              </p>
              {save.isError && (
                <p role="alert">
                  Could not save. Reopen the case to check the evidence and
                  latest status.
                </p>
              )}
              <Button type="submit" disabled={!ready}>
                {save.isPending
                  ? "Saving…"
                  : blind
                  ? "Submit assessment"
                  : follow
                  ? resolutions[choice] ?? "Save follow-up"
                  : choice === "approve"
                  ? "Approve correction"
                  : "Save decision"}
              </Button>
            </form>
          )}
        </>
      )}
    </Card>
  );
}

export default function QualityReviews({
  superAdmin,
  initialStage = "pending",
}: {
  superAdmin: boolean;
  initialStage?: QualityStage;
}) {
  const [stage, change] = useState<QualityStage>(
    superAdmin || initialStage === "approved" ? initialStage : "pending"
  );
  const [offset, page] = useState(0);
  const [selected, select] = useState<QualityItem | null>(null);
  const [receipt, notify] = useState("");
  const queue = useQuery({
    ...noCache,
    queryKey: [path, superAdmin, stage, offset],
    enabled: !selected,
    refetchInterval: 30000,
    queryFn: async () =>
      (
        await apiRequest("GET", path + "?stage=" + stage + "&offset=" + offset)
      ).json() as Promise<QualityPage>,
  });
  const data = queue.data;
  if (selected)
    return (
      <ReviewForm
        key={selected.id}
        item={selected}
        close={(message) => {
          select(null);
          notify(message ?? "");
          if (message && data?.items.length === 1 && offset) page(offset - 20);
        }}
      />
    );
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-2xl">Quality reviews</h1>
        <Button
          variant="outline"
          size="sm"
          disabled={queue.isFetching}
          onClick={() => void queue.refetch()}
        >
          <RefreshCw className="mr-2 size-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Only eligible cases are shown. Evidence views and decisions are logged.
        Disagreements go to a super admin.
      </p>
      {receipt && (
        <p role="status" className="rounded-lg border bg-muted/30 p-3 text-sm">
          {receipt}
        </p>
      )}
      {(superAdmin || stage === "approved" || !!data?.counts.approved) && (
        <div
          role="group"
          aria-label="Review stage"
          className="flex flex-wrap gap-2"
        >
          {qualityStages
            .filter(
              (key) => superAdmin || key === "pending" || key === "approved"
            )
            .map((key) => (
              <Button
                key={key}
                variant={stage === key ? "default" : "outline"}
                size="sm"
                aria-pressed={stage === key}
                onClick={() => {
                  change(key);
                  page(0);
                  notify("");
                }}
              >
                {qualityStageLabels[key]}
                {data && !queue.isError ? " · " + data.counts[key] : ""}
              </Button>
            ))}
        </div>
      )}
      {queue.isError ? (
        <p role="alert">Unable to load quality reviews. Refresh to retry.</p>
      ) : !data ? (
        <p role="status">Loading quality reviews…</p>
      ) : (
        <Card className="px-4 sm:px-6">
          <h2 className="py-4 font-display text-xl">
            {qualityStageLabels[stage]} · {data.counts[stage]}
          </h2>
          {data.items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="flex w-full items-center justify-between gap-2 border-t py-4 text-left text-sm hover:bg-muted/40"
              onClick={() => select(item)}
            >
              <span>
                {title(item)}
                {item.followUp && <Deadline task={item.followUp} />}
              </span>
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          ))}
          {!data.items.length && (
            <p className="pb-4 text-sm text-muted-foreground">
              {offset ? "No more cases." : "No eligible reviews here."}
            </p>
          )}
          {(offset > 0 || data.more) && (
            <div className="flex items-center justify-between border-t py-3">
              <Button
                variant="outline"
                size="sm"
                disabled={!offset}
                onClick={() => page(offset - 20)}
              >
                Previous
              </Button>
              <span>Page {offset / 20 + 1}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={!data.more}
                onClick={() => page(offset + 20)}
              >
                Next
              </Button>
            </div>
          )}
        </Card>
      )}
    </section>
  );
}
