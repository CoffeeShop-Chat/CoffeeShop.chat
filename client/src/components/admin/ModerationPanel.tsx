import {useGrant} from "./AdminPermissions";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight, Clock, RefreshCw } from "lucide-react";
import { features, type Feature, type Pause } from "@shared/incident";
import type { DeadlineFilter, ModerationOverview, QueueItem } from "@shared/moderation";
import { confirmedHistoryDays } from "@shared/moderation";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Deadline } from "./ReviewDeadlines";
import { PilotPanel } from "./PilotPanel";
import { ObservationPanel } from "./ObservationPanel";
import ReportQueue from "./ReportQueue";
import PostReportsQueue from "./PostReportsQueue";

function age(when: string) {
  const minutes = Math.floor((Date.now() - Date.parse(when)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

const kinds = { pilot: "Context review", auto: "Automatic flag", conversation: "Conversation", profile: "Profile", post: "Post" };

function EmergencyControls({ pauses, reload, canPause }: {
  pauses: Pause[]; reload: () => void; canPause: boolean;
}) {
  const [duration, setDuration] = useState(60);
  const save = useMutation({
    mutationFn: ({ feature, minutes }: { feature: Feature; minutes: number }) =>
      apiRequest("PUT", "/api/admin/moderation/pauses", { feature, minutes }),
    onSuccess: reload,
  });
  const active = pauses.filter(p => p.until);
  return (
    <Card className="px-5 py-4">
      <details>
        <summary className="cursor-pointer font-medium">
          Emergency controls · {active.length ? active.map(p => features[p.feature]).join(", ") + " paused" : "All features open"}
        </summary>
        <p className="my-3 text-sm text-muted-foreground">
          Pauses expire automatically. Existing chats, sign-in, reports and support stay available.
          {!canPause && " Only a super admin can change these settings."}
        </p>
        {canPause && <label className="flex items-center gap-3 text-sm mb-4">
          Pause for
          <select className="rounded-md border bg-background p-2" value={duration}
            onChange={event => setDuration(Number(event.target.value))}>
            <option value={15}>15 minutes</option><option value={60}>1 hour</option>
            <option value={360}>6 hours</option><option value={1440}>24 hours</option>
          </select>
        </label>}
        {pauses.map(({ feature, until }) => (
          <div key={feature} className="flex justify-between items-center gap-2 border-t py-2 text-sm">
            <div>{features[feature]}
              <p className={until ? "text-destructive" : "text-muted-foreground"}>
                {until ? "Paused until " + new Date(until).toLocaleString() : "Open"}
              </p>
            </div>
            {canPause && <Button variant="outline" size="sm" disabled={save.isPending}
              aria-label={`${until ? "Resume" : "Pause"} ${features[feature]}`}
              onClick={() => {
                if (until || window.confirm(`Pause ${features[feature].toLowerCase()} for ${duration} minutes?`)) {
                  save.mutate({ feature, minutes: until ? 0 : duration });
                }
              }}>
              {until ? "Resume" : "Pause"}
            </Button>}
          </div>
        ))}
        {save.isError && <p role="alert">Could not change this setting. Refresh and try again.</p>}
      </details>
    </Card>
  );
}

function DuelObservations() {
  const query = useQuery<{eligible:number; matches:number; players:Array<{
    player:string; score:number; duels:number; ranked:number; fast:number; answers:number;
    correct:number; spread:number; opponents:number; categories:number;
  }>}>({queryKey:["/api/admin/moderation/duels"], enabled:false, gcTime:0});
  return <Card className="px-5 py-4 text-sm">
    <details>
      <summary className="cursor-pointer font-medium">Duel fair play · observation only</summary>
      <p className="my-3">Latest 10,000 completed human duels in 30 days. A player needs at least 5 duels and 25 answers. Timing patterns can have innocent explanations. Never use a score alone to penalize a player.</p>
      <Button size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? "Checking…" : "Check patterns"}
      </Button>
      {query.isError && <p role="alert">Unable to check duel patterns.</p>}
      {query.data && <p className="py-2">{query.data.matches} of {query.data.eligible} eligible players matched multiple signals. Showing up to 20.</p>}
      {query.data?.players.map(row => <div className="border-t py-2" key={row.player}>
        <p className="break-all font-mono">Score {row.score}/100 · {row.player}</p>
        <p>{row.duels} duels ({row.ranked} ranked) · {row.opponents} opponents · {row.categories} categories</p>
        <p>{row.correct}/{row.answers} correct · {row.fast} long questions correct in under a second · timing standard deviation {row.spread} ms</p>
      </div>)}
    </details>
  </Card>;
}

function LocalSummary({ item }: { item: QueueItem }) {
  const summary = useMutation({
    mutationFn: async () => {
      const kind = item.kind === "post" ? "post" : "user";
      const response = await apiRequest("POST", `/api/admin/moderation/${kind}/${item.id}/summary`);
      return response.json() as Promise<{context: string; uncertainty: string}>;
    },
  });
  return (
    <section className="border-t pt-4 text-sm space-y-2">
      <p>Optional local AI review uses excerpts from the last 20 evidence items. Check the original before acting.</p>
      <Button size="sm" variant="outline" disabled={summary.isPending} onClick={() => summary.mutate()}>
        {summary.isPending ? "Summarizing…" : "Summarize evidence"}
      </Button>
      {summary.data && <div className="rounded-lg bg-muted p-4 break-words">
        <h3 className="font-semibold">AI summary</h3><p>{summary.data.context}</p>
        <h3 className="mt-2 font-semibold">What remains unclear</h3><p>{summary.data.uncertainty}</p>
      </div>}
      {summary.isError && <p role="alert">No summary available. Review the evidence directly.</p>}
    </section>
  );
}

export default function ModerationPanel({ canPause, initialDeadline = "all", openAppeals }: { canPause: boolean; initialDeadline?: DeadlineFilter; openAppeals?: () => void }) {
  const canOpenEvidence=useGrant("evidence");
  const canInvestigate=useGrant("investigations");
  const [offset, setOffset] = useState(0);
  const [deadline, setDeadline] = useState<DeadlineFilter>(initialDeadline);
  const [selected, select] = useState<QueueItem | null>(null);
  const overview = useQuery({
    queryKey: ["/api/admin/moderation", offset, deadline],
    queryFn: async () => (await apiRequest("GET", `/api/admin/moderation?offset=${offset}${deadline === "all" ? "" : "&deadline="+deadline}`)).json() as Promise<ModerationOverview>,
    staleTime: 0, gcTime: 0, refetchInterval: 30_000,
  });
  const reload = () => overview.refetch();
  const data = overview.data;
  if (!data) return overview.isError ? <Button onClick={reload}>Retry moderation queue</Button> : <p>Loading moderation queue…</p>;
  const { counts, items, oldest, flagQuality } = data;
  const total = deadline === "all" ? counts.pending : counts[deadline];
  const filter = (value: DeadlineFilter) => {
    setOffset(0);
    select(null);
    setDeadline(value);
  };
  const assessed = flagQuality ? flagQuality.confirmed + flagQuality.falsePositives : 0;
  const close = () => {
    select(null);
    if (offset && items.length <= 1) setOffset(offset - 20);
    else void reload();
  };
  const liveSelection = selected && (items.find(row => row.id === selected.id) ??
    (oldest?.id === selected.id ? oldest : null));
  const Detail = selected?.kind === "post" ? PostReportsQueue : ReportQueue;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl">Moderation</h1>
        <Button variant="ghost" size="sm" disabled={overview.isFetching} onClick={reload}>
          <RefreshCw className="mr-2 h-4 w-4"/>Refresh
        </Button>
      </div>
      {overview.isError && <p role="alert">Refresh failed. Counts may be out of date.</p>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[["Pending", counts.pending], ["Urgent", counts.urgent], ["High priority", counts.high],
          ["Opened / closed · 24h", `${counts.opened} / ${counts.closed}`]].map(([label,value]) =>
          <Card key={label} className="p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="font-display text-2xl">{value}</p>
          </Card>)}
      </div>
      {data.appeals>0 && openAppeals && <Card className="flex flex-wrap items-center justify-between gap-2 p-4">
        <span className="text-sm font-medium">Ban appeals awaiting review · {data.appeals}</span>
        <Button size="sm" variant="outline" onClick={openAppeals}>Review appeals</Button>
      </Card>}
      <Card className="space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Case queue</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter review deadlines">
            <Button size="sm" variant={deadline==="all" ? "default" : "outline"} aria-pressed={deadline==="all"} onClick={()=>filter("all")}>All pending</Button>
            <Button size="sm" variant={deadline==="mine" ? "default" : "outline"} aria-pressed={deadline==="mine"}
              onClick={()=>filter("mine")}>My cases · {counts.mine ?? 0}</Button>
            <Button size="sm" variant={deadline==="attention" ? "default" : "outline"} aria-pressed={deadline==="attention"}
              onClick={()=>filter("attention")}>Needs a reviewer · {counts.attention ?? 0}</Button>
            <Button size="sm" variant={deadline==="overdue" ? "destructive" : "outline"} aria-pressed={deadline==="overdue"}
              className={deadline!=="overdue" && counts.overdue ? "border-destructive/50 text-destructive" : ""}
              onClick={()=>filter("overdue")}>Overdue · {counts.overdue ?? 0}</Button>
            <Button size="sm" variant={deadline==="soon" ? "default" : "outline"} aria-pressed={deadline==="soon"} onClick={()=>filter("soon")}>Due soon · {counts.soon ?? 0}</Button>
          </div>
        </div>
        <p role="status" className="text-sm">
          {(counts.attention > 0 || deadline==="attention") && <span className="mb-1 block font-medium text-warn-text">Unclaimed second reviews and urgent cases due within four hours or overdue need a reviewer.</span>}
          {(counts.overdue > 0 || counts.soon > 0) &&
            <span className="mr-2 font-medium">{counts.overdue} overdue, {counts.soon} approaching deadline.</span>}
          <span className="text-muted-foreground">Urgent reports are due in 24 hours. Other reports are due in 5 days. Warnings appear 4 hours and 1 day before the respective deadlines.</span>
        </p>
      </Card>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {counts.urgent > 0 && <span className="text-destructive font-semibold mr-3"><AlertTriangle className="inline w-4 h-4" /> {counts.urgent} urgent</span>}
        {data.mailEnabled ? "Urgent alerts, deadline reminders and daily summary configured" : "Email alerts are off"}
        {data.lastDelivery && " · Last email " + age(data.lastDelivery)}
      </p>
      {deadline==="all" && flagQuality && (
        <Card className="px-5 py-4 text-sm">
          <h2 className="font-medium">Automatic flags · last 30 days</h2>
          <p className="mt-1">
            {flagQuality.confirmed} confirmed · {flagQuality.falsePositives} false positives · {flagQuality.unassessed} unassessed
          </p>
          <p className="mt-1 text-muted-foreground">
            {assessed ? `Precision was ${(100 * flagQuality.confirmed / assessed).toFixed(1)}% across ${assessed} assessed cases.`
              : "No moderator assessments yet."} Dismissals alone do not count as false positives.
          </p>
        </Card>
      )}
      {deadline==="all" && <ObservationPanel />}
      {deadline==="all" && canPause && <DuelObservations />}
      {deadline==="all" && canPause && <PilotPanel />}
      <EmergencyControls canPause={canPause} pauses={data.pauses} reload={reload} />
      {selected ? (
        <Card key={selected.id} className="p-4 md:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <Button size="sm" variant="outline" onClick={() => select(null)}>Back to queue</Button>
            {liveSelection ? (
              <div className="text-right text-sm">
                <p className="capitalize">{liveSelection.priority} · {kinds[liveSelection.kind]}</p>
                <Deadline item={liveSelection}/>
              </div>
            ) : (
              <p role="status" className="text-right text-sm text-muted-foreground">
                This case has moved off this page. Check the queue for its latest status.
              </p>
            )}
          </div>
          {(liveSelection ?? selected).repeated && <p>Similar safety concerns across multiple conversations in the last 30 days. Review each exchange independently.</p>}
          {liveSelection?.confirmedCount && (
            <p className="rounded-lg border bg-muted/40 p-3 text-sm">
              <strong>{liveSelection.confirmedCount} confirmed cases in the last {confirmedHistoryDays} days.</strong>{" "}
              {canInvestigate && "Open the risk timeline to check those decisions. "}Assess this report on its own evidence.
            </p>
          )}
          <Detail reportId={selected.id} onResolved={close} onWorkChanged={reload} />
          {canOpenEvidence && data.reviewEnabled && selected.kind !== "profile" && selected.kind !== "pilot" && <LocalSummary item={selected} />}
        </Card>
      ) : (
        <Card className="px-4 md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 py-4">
            <h2 className="font-display text-xl">{deadline==="all" ? "Awaiting review" : deadline==="soon" ? "Due soon" : deadline==="attention" ? "Needs a reviewer" : deadline==="mine" ? "My cases" : "Overdue reports"}</h2>
            {deadline==="all" && oldest && <Button variant="outline" size="sm" onClick={() => select(oldest)}>
              <Clock className="mr-2 h-4 w-4"/>Oldest · {age(oldest.opened)}
            </Button>}
          </div>
          {items.map(item =>
            <button type="button" key={item.id} onClick={() => select(item)}
              className="flex w-full items-center gap-3 border-t py-3 text-left text-sm hover:bg-muted">
              <span className={`w-20 capitalize font-semibold ${item.priority === "urgent" ? "text-destructive" : item.priority === "high" ? "text-warn" : "text-muted-foreground"}`}>
                {item.priority}
              </span>
              <span className="flex-1">{kinds[item.kind]} {item.repeated && "· Multiple conversations"} <span className="font-mono text-xs text-muted-foreground">#{item.id.slice(0, 6)}</span>
                {item.confirmedCount && <span className="block text-xs font-medium text-crema-text">{item.confirmedCount} confirmed cases · {confirmedHistoryDays} days</span>}
                <span className={"block text-xs "+(item.needsAttention ? "font-semibold text-warn-text" : "text-muted-foreground")}>
                  {item.secondReview && "Second review · "}{item.mine ? "Claimed by you" : item.claimed ? "Claimed" : item.needsAttention ? "Needs a reviewer" : "Unclaimed"}
                </span>
              </span>
              <span className="max-w-[42%] text-right">
                <time title={new Date(item.opened).toLocaleString()}>{age(item.opened)}</time>
                <Deadline item={item}/>
              </span>
              <ChevronRight className="h-4 w-4" />
            </button>)}
          {!items.length && <p className="py-6 text-muted-foreground">{offset ? "No more cases on this page." : deadline==="all" ? "No reports awaiting review." : "No reports match this filter."}</p>}
          {(offset > 0 || total > 20) && <div className="flex items-center justify-between border-t py-3">
            <Button variant="outline" size="sm" disabled={!offset} onClick={() => setOffset(offset - 20)}>Previous</Button>
            <span className="text-xs">Page {offset / 20 + 1}</span>
            <Button variant="outline" size="sm" disabled={offset + 20 >= total} onClick={() => setOffset(offset + 20)}>Next</Button>
          </div>}
        </Card>
      )}
    </div>
  );
}
