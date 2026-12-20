import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import {
  observationLabels,
  observationLanguages,
  observationNames,
  type Comparison,
  type ObservationInput,
  type ObservationLabel,
  type ObservationLanguage,
  type ObservationStatus,
} from "@shared/moderationObservation";
import { Card } from "../ui/card";

const endpoint = "/api/admin/moderation/observations";

function useObservationStatus(enabled = true) {
  return useQuery({
    queryKey: [endpoint],
    queryFn: async () => (await apiRequest("GET", endpoint)).json() as Promise<ObservationStatus>,
    enabled,
    staleTime: 15_000,
    gcTime: 0,
    refetchInterval: (query) => (query.state.data?.mode === "off" ? false : 30_000),
    retry: false,
  });
}

// A skipped label must not become "clear" or be inferred from the action.
export function useObservationFields(open: boolean) {
  const status = useObservationStatus(open);
  const [judgment, setJudgment] = useState<ObservationLabel | "">("");
  const [language, setLanguage] = useState<ObservationLanguage>("Unspecified");
  const enabled = open && status.data?.mode === "enabled";
  const observation: ObservationInput | undefined = enabled && judgment ? { judgment, language } : undefined;
  const reset = () => {
    setJudgment("");
    setLanguage("Unspecified");
  };
  const fields = enabled && (
    <fieldset className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <legend className="px-1 font-medium">Independent assessment · optional</legend>
      <p className="text-xs text-muted-foreground">
        Assess the reported person’s words. For multiple issues, prioritize child exploitation, current age
        disclosure, threats, then harassment. A local model will see excerpts only after closure.
      </p>
      <label className="grid gap-1">
        Evidence assessment
        <select
          className="min-w-0 rounded-md border bg-background p-2"
          value={judgment}
          onChange={(e) => setJudgment(e.target.value as ObservationLabel | "")}
        >
          <option value="">Skip comparison</option>
          {observationLabels.map((label) => (
            <option key={label} value={label}>
              {observationNames[label]}
            </option>
          ))}
        </select>
      </label>
      {judgment && judgment !== "uncertain" && (
        <label className="grid gap-1">
          Language
          <select
            className="rounded-md border bg-background p-2"
            value={language}
            onChange={(e) => setLanguage(e.target.value as ObservationLanguage)}
          >
            {observationLanguages.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      )}
    </fieldset>
  );
  return { fields, observation, reset };
}

function agreement(row: Comparison) {
  return row.compared ? ((100 * row.agreed) / row.compared).toFixed(1) + "%" : "—";
}

function Comparisons({ name, rows }: { name: string; rows: (Comparison & { label: string })[] }) {
  const visible = rows.filter((r) => r.compared + r.abstained > 0);
  if (!visible.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-right text-xs tabular-nums">
        <caption className="py-2 text-left text-sm font-semibold">{name}</caption>
        <thead className="text-muted-foreground">
          <tr>
            {["Group", "Agreed", "Missed", "Overflagged", "Wrong issue", "Abstained"].map((header) => (
              <th key={header} scope="col" className="whitespace-nowrap px-2 py-2 first:text-left">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={row.label} className="border-t">
              <th scope="row" className="px-2 py-2 text-left font-medium">
                {row.label}
              </th>
              <td className="whitespace-nowrap px-2">
                {row.compared ? row.agreed + "/" + row.compared + " · " + agreement(row) : "—"}
              </td>
              {[row.missed, row.overflagged, row.differentIssue, row.abstained].map((n, i) => (
                <td key={i} className="px-2">
                  {n}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ObservationPanel() {
  const { data, isError } = useObservationStatus();
  if (isError)
    return (
      <p className="text-sm text-muted-foreground">
        AI comparison status unavailable. Manual review remains available.
      </p>
    );
  if (!data || !data.mode || data.mode === "off") return null;
  const s = data.stats;
  if (data.mode === "unconfigured")
    return (
      <Card className="px-5 py-4 text-sm">
        AI observation is paused. Check the local model and offline settings. No evidence is being processed.
      </Card>
    );
  if (!s)
    return (
      <p className="text-sm text-muted-foreground">
        AI observation is on. Optional assessments are compared only after review.
      </p>
    );
  const c = s.overall;
  return (
    <Card className="px-5 py-4 text-sm">
      <details>
        <summary className="cursor-pointer font-medium">
          AI observation · last 30 days ·{" "}
          {c.compared
            ? agreement(c) + " agreement across " + c.compared + (c.compared === 1 ? " case" : " cases")
            : "No comparisons yet"}
        </summary>
        <div className="mt-4 space-y-3">
          <p className="break-words text-muted-foreground">
            Local model {s.model} · {s.version}. Predictions cannot change case priority or account access.
          </p>
          <p>
            {s.completed} completed ({c.abstained} model abstentions) · {s.queued} waiting · {s.failed} failed
            · {s.skipped} ineligible · {s.humanUncertain} uncertain staff assessments
          </p>
          {s.lastSuccess && <p>Last completed {new Date(s.lastSuccess).toLocaleString()}</p>}
          {s.failed > 0 && (
            <p role="status" className="text-destructive">
              Some comparisons failed. Check the local model service.
            </p>
          )}
          <Comparisons
            name="By staff assessment"
            rows={s.categories.map((row) => ({ ...row, label: observationNames[row.category] }))}
          />
          <Comparisons
            name="By language"
            rows={s.languages.map((row) => ({ ...row, label: row.language }))}
          />
          {s.disagreements.length > 0 && (
            <div>
              <h4 className="font-semibold mb-2">Where the model disagreed</h4>
              <ul className="space-y-1 text-xs">
                {s.disagreements.map((pair) => (
                  <li key={pair.judgment + pair.prediction}>
                    Staff chose {observationNames[pair.judgment]}. Model chose{" "}
                    {observationNames[pair.prediction]} ({pair.count}).
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Agreement counts exact matches on closed cases with a definite label from both reviewers. A miss
            means the model saw no issue. Overflagging means staff saw no issue. Wrong issue means both saw a
            concern but chose different categories. Model abstentions are excluded. This sample cannot
            estimate accuracy across all chats.
          </p>
        </div>
      </details>
    </Card>
  );
}
