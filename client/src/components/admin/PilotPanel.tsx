import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import {
  observationLanguages,
  observationNames,
  type ObservationLanguage,
} from "@shared/moderationObservation";
import {
  categoryNames,
  comparisonLabel,
  isFlag,
  pilotCategories,
  pilotLimits,
  type PilotBucket,
  type PilotCategory,
  type PilotRelease,
  type PilotStatus,
} from "@shared/moderationPilot";
import { Button } from "../ui/button";
import { Card } from "../ui/card";

const selectStyle = "min-w-0 rounded-md border bg-background p-2";
export function usePilotFields(enforcing: boolean) {
  const [category, choose] = useState<PilotCategory | "">("");
  const [language, select] = useState<ObservationLanguage | "">("");
  const incompatible = enforcing && category && !isFlag(comparisonLabel(category));
  const reset = () => {
    choose("");
    select("");
  };
  const fields = (
    <fieldset className="grid gap-3 rounded-lg border p-3 text-sm">
      <legend className="px-1 font-medium">Independent assessment</legend>
      <p className="text-xs text-muted-foreground">
        Assess the sender’s behavior. Distinguish quotes and friendly teasing from an attack. Choose the most
        serious issue shown.
      </p>
      <label className="grid gap-1">
        What does the evidence show?
        <select
          className={selectStyle}
          value={category}
          onChange={(e) => choose(e.target.value as PilotCategory | "")}
        >
          <option value="">Choose an assessment</option>
          {pilotCategories.map((c) => (
            <option key={c} value={c}>
              {categoryNames[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1">
        Language
        <select
          className={selectStyle}
          value={language}
          onChange={(e) => select(e.target.value as ObservationLanguage | "")}
        >
          <option value="">Choose a language</option>
          {observationLanguages.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      </label>
      {incompatible && (
        <p role="alert">
          This assessment does not support enforcement. Dismiss the case or request another review.
        </p>
      )}
    </fieldset>
  );
  return {
    reset,
    fields,
    feedback: { category, language },
    valid: !!category && !!language && !incompatible,
  };
}

function totals(buckets: PilotBucket[]) {
  let flags = 0,
    correct = 0,
    falseAlarms = 0,
    wrong = 0,
    checks = 0,
    missed = 0,
    abstained = 0,
    unresolved = 0;
  for (const { prediction, category, count } of buckets) {
    const human = comparisonLabel(category);
    if (human === "uncertain") {
      unresolved += count;
      continue;
    }
    if (isFlag(prediction)) {
      flags += count;
      if (prediction === human) correct += count;
      else if (human === "clear") falseAlarms += count;
      else wrong += count;
    } else {
      checks += count;
      if (isFlag(human)) missed += count;
      if (prediction === "uncertain") abstained += count;
    }
  }
  return [flags, correct, falseAlarms, wrong, checks, missed, abstained, unresolved];
}

function Results({ buckets }: { buckets: PilotBucket[] }) {
  const [language, choose] = useState("");
  const subset = buckets.filter((b) => !language || language === b.language);
  const groups: [string, PilotBucket[]][] = [
    ["All assessments", subset],
    ...pilotCategories.map((c): [string, PilotBucket[]] => [
      categoryNames[c],
      subset.filter((b) => b.category === c),
    ]),
  ];
  const errors = subset.filter(
    (b) =>
      b.category !== "uncertain" &&
      comparisonLabel(b.category) !== b.prediction &&
      (isFlag(b.prediction) || isFlag(comparisonLabel(b.category)))
  );
  return (
    <div className="mt-3 space-y-3">
      <label className="flex flex-wrap items-center gap-2">
        Language
        <select className={selectStyle} value={language} onChange={(e) => choose(e.target.value)}>
          <option value="">All languages</option>
          {observationLanguages
            .filter((l) => buckets.some((b) => b.language === l))
            .map((l) => (
              <option key={l}>{l}</option>
            ))}
        </select>
      </label>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right tabular-nums">
          <caption className="mb-2 text-left">Closed reviews in the last 30 days</caption>
          <thead>
            <tr>
              <th className="text-left">Staff assessment</th>
              {[
                "Flags",
                "Matched",
                "False alarms",
                "Wrong issue",
                "Checks",
                "Misses",
                "AI unsure",
                "Staff unsure",
              ].map((h) => (
                <th key={h} className="px-2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups
              .filter(([, items]) => items.length)
              .map(([name, items]) => (
                <tr className="border-t" key={name}>
                  <th scope="row" className="py-2 text-left font-medium">
                    {name}
                  </th>
                  {totals(items).map((v, i) => (
                    <td className="px-2" key={i}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Checks sample messages the model cleared or was unsure about. Misses include issues found in either
        group. We count uncertain staff assessments separately. These samples cannot measure accuracy across
        all chats.
      </p>
      {errors.length > 0 && (
        <details>
          <summary className="cursor-pointer">Review disagreements</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {errors.map((b) => (
              <li key={[b.category, b.language, b.prediction].join("/")}>
                {b.language} · Staff chose {categoryNames[b.category]}. AI chose{" "}
                {observationNames[b.prediction]} ({b.count}).
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const endpoint = "/api/admin/moderation/pilot";
export function PilotPanel() {
  const [confirming, confirm] = useState<PilotRelease | null>(null);
  const status = useQuery({
    queryKey: [endpoint],
    queryFn: async () => (await apiRequest("GET", endpoint)).json() as Promise<PilotStatus>,
    refetchInterval: (q) => (q.state.data?.mode === "off" ? false : 30000),
    gcTime: 0,
    retry: false,
  });
  const save = useMutation({
    mutationFn: (release: PilotRelease | null) => apiRequest("PUT", endpoint, { release }),
    onSettled: () => {
      confirm(null);
      void status.refetch();
    },
  });
  const data = status.data;
  if (status.isError)
    return <p role="alert">Could not verify pilot status. Refresh before changing settings.</p>;
  if (!data || !data.jobs || (data.mode === "off" && !data.pending && !data.history.length)) return null;
  const { jobs, release, history, mode } = data;
  return (
    <Card className="min-w-0 space-y-3 px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          DM review pilot ·{" "}
          {mode === "active"
            ? "Running"
            : mode === "ready"
            ? "Awaiting approval"
            : mode === "unconfigured"
            ? "Configuration incomplete"
            : "Off"}
        </h3>
        {mode === "active" ? (
          <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate(null)}>
            Stop pilot
          </Button>
        ) : (
          release &&
          !confirming && (
            <Button size="sm" variant="outline" onClick={() => confirm(release)}>
              Review activation
            </Button>
          )
        )}
      </div>
      {release && (
        <p className="break-words font-mono text-xs">
          {release.model} · {release.version}
        </p>
      )}
      {mode === "unconfigured" && (
        <p>Check the local model, offline settings, observation mode and revision.</p>
      )}
      {confirming && mode === "ready" && (
        <div className="rounded-lg border p-3 space-y-3">
          <p>
            Start local review with {confirming.model} · {confirming.version}? This samples{" "}
            {pilotLimits.percent}% of eligible new text DMs and up to four earlier messages. Staff may see
            excerpts from flagged and randomly checked conversations.
          </p>
          <p>
            Daily limits are {pilotLimits.jobs} messages, {pilotLimits.flags} flags and {pilotLimits.checks}{" "}
            independent checks. Only start after privacy review, offline testing and staffing approval.
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(confirming)}>
              Start pilot
            </Button>
            <Button size="sm" variant="outline" onClick={() => confirm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {save.isError && (
        <p role="alert">Could not change the pilot. Check the current release and try again.</p>
      )}
      <p>{data.pending} pending reviews · Last 24 hours across releases</p>
      <p className="text-xs text-muted-foreground">
        {jobs.finished} processed · {jobs.queued} waiting or running · {jobs.failed} failed · {jobs.expired}{" "}
        expired · {jobs.capped} limited by review caps
      </p>
      {history.length === 0 && (
        <p className="text-muted-foreground">No closed reviews in the last 30 days.</p>
      )}
      {history.map((group) => (
        <details className="border-t pt-3" key={group.model + "/" + group.version}>
          <summary className="cursor-pointer break-words">
            {group.model} · {group.version} · {group.buckets.reduce((n, b) => n + b.count, 0)} reviewed
          </summary>
          <Results buckets={group.buckets} />
        </details>
      ))}
    </Card>
  );
}
