import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight, RefreshCw, ShieldCheck } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import {
  defaultThresholds,
  limits,
  staffOutcomes,
  staffRules,
  thresholdKeys,
  thresholdSchema,
  type StaffRule,
  type StaffAlert,
  type StaffAlertDetail,
  type StaffThresholds,
  type StaffAlertQueue,
} from "@shared/staffAlerts";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { RiskTimeline } from "./RiskTimeline";
import { Textarea } from "../ui/textarea";

const path = "/api/admin/staff-alerts";
const fresh = {
  retry: false,
  gcTime: 0,
  staleTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;
const when = (date: string) =>
  new Date(date).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const describe = (a: StaffAlert) =>
  a.total
    ? a.count +
      " of " +
      a.total +
      " · " +
      ((100 * a.count) / a.total).toFixed(1) +
      "%"
    : a.count +
      " " +
      (a.count === 1
        ? staffRules[a.rule].unit.replace(/s$/, "")
        : staffRules[a.rule].unit);
const guidance: Record<StaffRule, string> = {
  exports:
    "Check whether the exports match an authorized audit or a report split into smaller files. Counts include generated CSV files, even if the browser cancelled the download. Summary views are excluded.",
  permissions:
    "Compare these changes with planned rotations, quarterly reviews and emergency removals. Each moderator counts once. The timeline shows their latest permanent change, temporary grant or early revocation in this window.",
  requests:
    "Check Moderator access and Request history for resubmissions after rejections or withdrawals. Each submitted request counts once, including requests for the same moderator. Decisions and withdrawals do not increase this count.",
  evidence:
    "Check the assignment history and any handoffs before judging why the evidence was opened. A claim can expire during review.",
  volume:
    "Check for a coordinated spam wave. This count includes individual bans and suspensions. Bulk operations are excluded.",
  reversals:
    "Compare the original decisions with the reasons for lifting them. Appeals and approved lifts are excluded.",
  repeated:
    "Check whether separate incidents justified the repeated actions. A small workload can inflate one account’s share.",
  dismissals:
    "Check a sample of the urgent decisions, including false positives. This rate covers the moderator’s resolved urgent reports.",
  conflict:
    "Check whether recusal was appropriate. A friendship or prior two-way chat alone cannot establish bias.",
};

const countKey = [path, "count"];
function useStaffAlertCount() {
  return useQuery({
    ...fresh,
    queryKey: countKey,
    refetchInterval: 60000,
    queryFn: async () =>
      (await apiRequest("GET", path + "/count")).json() as Promise<{
        open: number;
      }>,
  });
}
export function StaffAlertCount() {
  const q = useStaffAlertCount();
  if (q.isError || !q.data?.open) return null;
  return (
    <span
      aria-live="polite"
      className="ml-1.5 rounded-md bg-primary px-1.5 text-xs text-primary-foreground"
    >
      {q.data.open} open
    </span>
  );
}
export function StaffAlertNotice({ onOpen }: { onOpen: () => void }) {
  const q = useStaffAlertCount();
  if (q.isError)
    return (
      <p role="status" className="mb-3 text-sm">
        Staff alert count unavailable. Open Staff alerts to retry.
      </p>
    );
  if (!q.data?.open) return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-3 p-4">
      <ShieldCheck className="size-5" aria-hidden="true" />
      <p className="mr-auto font-medium">Staff activity needs review</p>
      <Button size="sm" onClick={onOpen}>
        Staff alerts · {q.data.open}
      </Button>
    </Card>
  );
}

type Close = (message?: string) => void;
function Settings({
  current,
  close,
}: {
  current: StaffThresholds;
  close: Close;
}) {
  const [values, setValues] = useState(current);
  const [confirmed, confirm] = useState(false);
  const changed = thresholdKeys.some((k) => values[k] !== current[k]);
  const save = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: () =>
      apiRequest("POST", path + "/thresholds", {
        thresholds: values,
        previous: current,
        confirmed,
      }),
    onSuccess: () =>
      close("Thresholds saved. Existing alerts stay open for review."),
  });
  return (
    <Card className="space-y-4 p-5">
      <h2 className="font-display text-xl">Alert thresholds</h2>
      <p className="text-sm text-muted-foreground">
        Changes apply to all staff at the next scan. Threshold changes and
        reviews are logged.
      </p>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (
            confirmed &&
            changed &&
            thresholdSchema.safeParse(values).success &&
            !save.isPending
          )
            save.mutate();
        }}
      >
        <fieldset
          className="grid gap-4 sm:grid-cols-2"
          disabled={save.isPending}
        >
          {thresholdKeys.map((k) => (
            <label key={k} className="grid content-end gap-1 text-sm">
              {limits[k].label}
              <input
                className="min-w-0 rounded-md border bg-background px-3 py-2"
                type="number"
                min={limits[k].min}
                max={limits[k].max}
                step={1}
                required
                value={Number.isFinite(values[k]) ? values[k] : ""}
                onChange={(e) => {
                  setValues({ ...values, [k]: e.target.valueAsNumber });
                  confirm(false);
                }}
              />
            </label>
          ))}
        </fieldset>
        <p className="text-sm">
          Repeated actions must meet both the count and share thresholds. The
          urgent dismissal rate also requires the minimum number of decisions.
          Permission changes count each affected moderator once per window.
          Exports and sensitive requests count separately for each
          administrator.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={confirmed}
            onChange={(e) => confirm(e.target.checked)}
          />
          I reviewed the new thresholds and confirm this change.
        </label>
        {save.isError && (
          <p role="alert">
            Could not save. Return to the queue and refresh to check the current
            settings.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={
              !changed ||
              !confirmed ||
              save.isPending ||
              !thresholdSchema.safeParse(values).success
            }
          >
            Save thresholds
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={() => {
              setValues(defaultThresholds);
              confirm(false);
            }}
          >
            Use defaults
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => close()}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Investigation({ id, close }: { id: string; close: Close }) {
  const [outcome, select] = useState("");
  const [note, write] = useState("");
  const [confirmed, confirm] = useState(false);
  const url = path + "/" + id;
  const q = useQuery({
    ...fresh,
    queryKey: [path, id],
    queryFn: async () =>
      (await apiRequest("GET", url)).json() as Promise<StaffAlertDetail>,
  });
  const row = q.data;
  const save = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: () =>
      apiRequest("POST", url + "/resolve", {
        viewId: row!.viewId,
        note: note.trim(),
        confirmed,
        outcome,
      }),
    onSuccess: () =>
      close(
        "Review recorded. Staff permissions and account access are unchanged."
      ),
  });
  const ready =
    confirmed && !!outcome && /[\p{L}\p{N}]/u.test(note) && !save.isPending;
  return (
    <Card className="space-y-5 p-4 sm:p-6">
      <Button
        variant="outline"
        size="sm"
        disabled={save.isPending}
        onClick={() => close()}
      >
        Back to staff alerts
      </Button>
      {q.isError ? (
        <p role="alert">
          Could not open this alert. Return to the queue and refresh.
        </p>
      ) : !row ? (
        <p role="status">Loading timeline…</p>
      ) : (
        <>
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">
              {row.moderator} · {staffRules[row.rule].window}
            </p>
            <h2 className="font-display text-2xl">
              {staffRules[row.rule].title}
            </h2>
            <p className="font-medium">{describe(row)}</p>
            <p className="text-sm text-muted-foreground">
              Threshold · {row.threshold} · Detected {when(row.openedAt)}
            </p>
          </div>
          <p className="rounded-lg bg-muted p-3 text-sm">
            {guidance[row.rule]}
          </p>
          <section>
            <h3 className="font-semibold">Activity timeline</h3>
            <p className="mb-2 text-sm text-muted-foreground">
              Latest contributing audit events, up to 50. Each reference
              identifies a source log.
            </p>
            <ol className="max-h-96 divide-y overflow-y-auto">
              {row.events.map((e) => (
                <li
                  key={e.source}
                  className="flex flex-wrap justify-between gap-x-3 py-3 text-sm"
                >
                  <div>
                    <p className="font-medium">{e.label}</p>
                    {e.staffTarget && (
                      <p className="break-all">Moderator · {e.staffTarget}</p>
                    )}
                    {e.exportRows != null && (
                      <p>
                        {e.exportRows.toLocaleString()}{" "}
                        {e.exportRows === 1 ? "row" : "rows"}
                      </p>
                    )}
                    <p className="break-all">
                      {e.account}
                      {e.issuer && " · Original moderator " + e.issuer}
                    </p>
                    {e.accountId && e.account && (
                      <RiskTimeline
                        userId={e.accountId}
                        username={e.account}
                        currentCase={e.caseId ?? undefined}
                      />
                    )}
                  </div>
                  <div className="text-muted-foreground">
                    <time dateTime={e.at}>{when(e.at)}</time>
                    <p className="font-mono text-xs" title={e.source}>
                      #{e.source.slice(0, 8)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
            {!row.events.length && (
              <p>Source events are no longer available.</p>
            )}
          </section>
          {row.closedAt && row.outcome ? (
            <section className="space-y-2 border-t pt-4">
              <h3 className="font-semibold">{staffOutcomes[row.outcome]}</h3>
              <p className="text-sm">
                {row.reviewedBy ?? "Former staff"} · {when(row.closedAt)}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">
                {row.note}
              </p>
            </section>
          ) : (
            <form
              className="space-y-4 border-t pt-4 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                if (ready) save.mutate();
              }}
            >
              <label className="grid max-w-lg gap-2 font-medium">
                Review outcome
                <select
                  required
                  className="min-w-0 rounded-md border bg-background p-2 font-normal"
                  value={outcome}
                  onChange={(e) => {
                    select(e.target.value);
                    confirm(false);
                  }}
                >
                  <option value="">Choose an outcome</option>
                  {Object.entries(staffOutcomes).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 font-medium">
                Private review note
                <Textarea
                  value={note}
                  rows={3}
                  maxLength={500}
                  required
                  placeholder="Describe what you checked. Omit names and message text."
                  onChange={(e) => {
                    write(e.target.value);
                    confirm(false);
                  }}
                />
              </label>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                I reviewed the timeline and relevant context.
              </label>
              <p className="text-muted-foreground">
                Closing records your finding only. Leave the alert open if
                follow-up is pending.
              </p>
              {save.isError && (
                <p role="alert">
                  Could not close. Reopen the alert to check for new events or
                  an expired view.
                </p>
              )}
              <Button type="submit" disabled={!ready}>
                Record review and close
              </Button>
            </form>
          )}
        </>
      )}
    </Card>
  );
}

export default function StaffAlerts() {
  const [stage, change] = useState<"open" | "closed">("open");
  const [offset, page] = useState(0);
  const [selected, select] = useState("");
  const [settings, edit] = useState(false);
  const [notice, notify] = useState("");
  const q = useQuery({
    ...fresh,
    queryKey: [path, stage, offset],
    enabled: !settings && !selected,
    queryFn: async () =>
      (
        await apiRequest("GET", path + "?stage=" + stage + "&offset=" + offset)
      ).json() as Promise<StaffAlertQueue>,
  });
  const data = q.data;
  // Poll just the count. Reload the audited queue only when a newer
  // count differs, without interrupting an investigation or settings edit.
  const counts = useStaffAlertCount();
  const refetch = q.refetch;
  const refreshNeeded =
    !settings &&
    !selected &&
    !q.isError &&
    !q.isFetching &&
    !!data &&
    !counts.isError &&
    counts.data?.open !== undefined &&
    counts.dataUpdatedAt > q.dataUpdatedAt &&
    counts.data.open !== data.open;
  useEffect(() => {
    if (refreshNeeded) void refetch();
  }, [refreshNeeded, refetch]);
  const close: Close = (message) => {
    if (message && selected && data?.items.length === 1 && offset)
      page(offset - 20);
    select("");
    edit(false);
    notify(message ?? "");
  };
  if (selected) return <Investigation id={selected} close={close} />;
  if (settings && data)
    return <Settings current={data.thresholds} close={close} />;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto font-display text-2xl">Staff alerts</h1>
        <Button
          variant="outline"
          size="sm"
          disabled={q.isError || !data || q.isFetching}
          onClick={() => edit(true)}
        >
          Thresholds
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          <RefreshCw className="mr-2 size-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Private to super admins. Review the context before drawing conclusions.
        A flag alone cannot establish misconduct. Alerts about your own activity
        are hidden.
      </p>
      {notice && (
        <p role="status" className="rounded-lg border bg-muted/30 p-3 text-sm">
          {notice}
        </p>
      )}
      <div className="flex gap-2" role="group" aria-label="Alert status">
        {(["open", "closed"] as const).map((key) => (
          <Button
            key={key}
            size="sm"
            variant={stage === key ? "default" : "outline"}
            aria-pressed={stage === key}
            onClick={() => {
              change(key);
              page(0);
              notify("");
            }}
          >
            {key === "open"
              ? "Open" + (data && !q.isError ? " · " + data.open : "")
              : "Reviewed"}
          </Button>
        ))}
      </div>
      {q.isError ? (
        <p role="alert">Unable to load staff alerts. Refresh to retry.</p>
      ) : !data ? (
        <p role="status">Checking staff activity…</p>
      ) : (
        <Card className="divide-y px-4 sm:px-6">
          {!data.items.length && (
            <p className="py-6 text-sm text-muted-foreground">
              {offset
                ? "No more alerts."
                : stage === "open"
                ? "No open alerts for you to review."
                : "No reviewed alerts."}
            </p>
          )}
          {data.items.map((a) => (
            <button
              key={a.id}
              type="button"
              className="flex w-full items-center gap-3 py-4 text-left text-sm hover:bg-muted/40"
              onClick={() => select(a.id)}
            >
              <span className="flex flex-1 flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="block break-all">{a.moderator}</strong>
                  {staffRules[a.rule].title}
                </span>
                <span>
                  <span className="block font-medium">
                    {describe(a)} · {staffRules[a.rule].window}
                  </span>
                  <span className="text-muted-foreground">
                    {a.closedAt ? "Reviewed" : "Last event"} ·{" "}
                    {when(a.closedAt ?? a.lastAt)}
                  </span>
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
            </button>
          ))}
          {(offset > 0 || data.more) && (
            <div className="flex items-center justify-between py-3 text-sm">
              <Button
                size="sm"
                variant="outline"
                disabled={!offset}
                onClick={() => page(offset - 20)}
              >
                Previous
              </Button>
              Page {1 + offset / 20}
              <Button
                size="sm"
                variant="outline"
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
