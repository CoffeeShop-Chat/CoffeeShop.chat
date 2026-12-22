import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import {
  approvalKinds,
  type ApprovalItem,
  type ApprovalDetail,
} from "@shared/moderationSafeguards";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Textarea } from "../ui/textarea";
import { RiskTimeline } from "./RiskTimeline";

const path = "/api/admin/approvals";
const fresh = {
  retry: false,
  gcTime: 0,
  staleTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;
const when = (date: string) => new Date(date).toLocaleString();
type Row = ApprovalItem & {
  status?: string;
  reviewer?: string;
  reviewedAt?: string;
};
function useQueue(offset = 0, history = false) {
  const url =
    path + "?offset=" + offset + (history ? "&history=emergency" : "");
  return useQuery<{ items: Row[]; more: boolean; total?: number }>({
    ...fresh,
    queryKey: [url],
    queryFn: async () => (await apiRequest("GET", url)).json(),
    refetchInterval: 30000,
  });
}
export function ApprovalNotice({ onOpen }: { onOpen: () => void }) {
  const q = useQueue();
  const count = q.data?.total;
  if (!count || q.isError) return null;
  return (
    <Button
      variant="outline"
      className="h-auto whitespace-normal"
      onClick={onOpen}
    >
      <ShieldCheck className="mr-2 h-4 w-4" />
      Review pending approvals ({count})
      {q.data?.items?.[0]?.kind === "emergency"
        ? " · Emergency review needed"
        : ""}
    </Button>
  );
}
function Review({
  id,
  onClose,
}: {
  id: string;
  onClose: (status?: string) => void;
}) {
  const [answer, setAnswer] = useState<boolean>();
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const q = useQuery<ApprovalDetail>({
    ...fresh,
    queryKey: [path, id],
    queryFn: async () => (await apiRequest("GET", path + "/" + id)).json(),
  });
  const row = q.data;
  const save = useMutation({
    mutationFn: async () =>
      (
        await apiRequest("POST", path + "/" + id + "/decision", {
          viewId: row!.viewId,
          approve: answer,
          note: note.trim(),
          confirmed,
        })
      ).json(),
    onSuccess: (result) => onClose(result.status),
  });
  if (!row || q.isError)
    return (
      <div className="space-y-2">
        <p role="status">
          {q.isError
            ? "This request is unavailable. Refresh the queue."
            : "Opening request…"}
        </p>
        <Button variant="outline" onClick={() => onClose()}>
          Back to queue
        </Button>
      </div>
    );
  const emergency = row.kind === "emergency";
  const canApprove =
    emergency || (row.active && row.targets.length === row.count);
  const yes = emergency
    ? "Confirm intervention"
    : row.kind === "bulk"
    ? "Approve permanent bans"
    : "Approve unban";
  const no = emergency
    ? row.active
      ? "Release hold"
      : "Mark unjustified"
    : "Decline";
  return (
    <Card className="space-y-4 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{approvalKinds[row.kind]}</h3>
        <Button
          variant="outline"
          size="sm"
          disabled={save.isPending}
          onClick={() => onClose()}
        >
          Back to queue
        </Button>
      </div>
      <p>
        Requested by {row.requester} · {when(row.createdAt)}
      </p>
      <div className="rounded-md border bg-muted/40 p-3 break-words">
        <p className="font-semibold">Reason for request</p>
        <p>{row.reason}</p>
        {row.banReason && (
          <>
            <p className="mt-2 font-semibold">Original ban reason</p>
            <p>{row.banReason}</p>
          </>
        )}
      </div>
      <h4 className="font-semibold">Affected accounts ({row.count})</h4>
      <ul className="max-h-64 overflow-y-auto divide-y">
        {row.targets.map((t) => (
          <li
            key={t.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <span className="break-all">{t.username}</span>
            <RiskTimeline userId={t.id} username={t.username} />
          </li>
        ))}
      </ul>
      <p>
        {emergency
          ? row.active
            ? "Hold ends by " +
              when(row.expiresAt) +
              ". Confirmation does not extend it."
            : "The hold ended. This review only records your finding."
          : canApprove
          ? "Request expires " + when(row.expiresAt)
          : "The ban or account changed. Decline and request a new review."}
      </p>
      <fieldset disabled={save.isPending || save.isError} className="space-y-3">
        <legend className="font-semibold">Your decision</legend>
        {[true, false].map((option) => (
          <label key={String(option)} className="flex items-center gap-2">
            <input
              type="radio"
              name="decision"
              checked={answer === option}
              disabled={option && !canApprove}
              onChange={() => {
                setAnswer(option);
                setConfirmed(false);
              }}
            />
            {option ? yes : no}
          </label>
        ))}
        <label className="block">
          Review note (10–500 characters)
          <Textarea
            className="mt-1"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I reviewed the accounts and agree with the selected decision.
        </label>
        <Button
          disabled={
            !confirmed ||
            answer === undefined ||
            note.trim().length < 10 ||
            save.isPending
          }
          onClick={() => save.mutate()}
        >
          Record decision
        </Button>
      </fieldset>
      {save.isError && (
        <p role="alert">
          {save.error instanceof Error && save.error.message.startsWith("409: ")
            ? save.error.message.slice(5)
            : "Unable to verify this decision. Reopen the queue to check its status."}
        </p>
      )}
    </Card>
  );
}
export default function Approvals({ superAdmin }: { superAdmin: boolean }) {
  const [offset, setOffset] = useState(0);
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [result, setResult] = useState("");
  const q = useQueue(offset, history);
  if (selected)
    return (
      <Review
        key={selected}
        id={selected}
        onClose={(status) => {
          setSelected(undefined);
          setResult(status ? "Decision recorded · " + status : "");
          void q.refetch();
        }}
      />
    );
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">
          {history ? "Emergency hold log" : "Approvals"}
        </h2>
        <div className="flex flex-wrap gap-2">
          {superAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setOffset(0);
                setResult("");
                setHistory(!history);
              }}
            >
              {history ? "Pending reviews" : "Emergency hold log"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            Refresh
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {history
          ? "All interventions, including expired holds awaiting review."
          : "Only requests you can independently review appear here. Emergency holds come first."}
      </p>
      {result && <p role="status">{result}</p>}
      {q.isError ? (
        <p role="alert">Unable to load approvals. Refresh to try again.</p>
      ) : !q.data ? (
        <p>Loading…</p>
      ) : !q.data.items?.length ? (
        <p>
          {history
            ? "No interventions on this page."
            : "No requests awaiting your review on this page."}
        </p>
      ) : (
        q.data.items.map((r) => (
          <Card
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
          >
            <div className="space-y-1">
              <h3 className="font-semibold">
                {approvalKinds[r.kind]}{" "}
                {r.kind === "bulk" && "· " + r.count + " accounts"}
              </h3>
              <p>
                {r.requester} · {when(r.createdAt)}
              </p>
              <p className="text-muted-foreground">
                {r.kind === "emergency" ? "Hold deadline" : "Expires"} ·{" "}
                {when(r.expiresAt)}
              </p>
            </div>
            {history ? (
              <div>
                <p className="capitalize">{r.status}</p>
                <p>
                  {r.reviewedAt &&
                    (r.reviewer ?? "Former staff") + " · " + when(r.reviewedAt)}
                </p>
                <p className="font-mono text-xs">#{r.id.slice(0, 8)}</p>
              </div>
            ) : (
              <Button size="sm" onClick={() => setSelected(r.id)}>
                Review request
              </Button>
            )}
          </Card>
        ))
      )}
      {(offset > 0 || q.data?.more) && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!offset}
            onClick={() => setOffset(offset - 20)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={!q.data?.more}
            onClick={() => setOffset(offset + 20)}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}
