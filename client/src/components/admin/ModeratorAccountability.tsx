import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import {
  accountabilityWindows,
  type Accountability,
  type AccountabilityWindow,
  type DecisionGroup,
} from "@shared/accountability";
import {
  recommendationLabels,
  type EnforcementAction,
} from "@shared/enforcement";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";

const endpoint = "/api/admin/moderation/accountability";
const actions = Object.keys(recommendationLabels) as EnforcementAction[];
const outcomes = {
  warn_user: "Warning",
  restrict_user: "Restriction",
  suspend_user: "Suspension",
  ban_user: "Ban",
};
const colors = {
  warn_user: "bg-sky-500",
  restrict_user: "bg-teal-500",
  suspend_user: "bg-amber-500",
  ban_user: "bg-rose-500",
};
const ratio = (n: number, d: number) => (d ? n + " / " + d : "—");
const percent = (n: number, d: number) =>
  d ? ((100 * n) / d).toFixed(1) + "%" : "—";
const name = (moderator: string | null) => moderator ?? "Unattributed";
const columns = [
  "Closed",
  "Dismissed",
  "Bans lifted on appeal",
  "Overrides",
  "Explained overrides",
  "Evidence opened",
];

function Overview({ data }: { data: Accountability }) {
  const m = data.totals;
  const cards = [
    ["Closed reports", m.closed, m.dismissed + " dismissed"],
    [
      "Bans lifted on appeal",
      percent(m.lifted, m.decided),
      m.decided
        ? m.lifted + " of " + m.decided + " decided appeals"
        : "No decided appeals",
    ],
    [
      "Guidance overrides",
      percent(m.overrides, m.guided),
      m.guided
        ? m.overrides + " of " + m.guided + " guided decisions"
        : "No guided decisions",
    ],
    [
      "Evidence opened",
      percent(m.opened, m.evidenceCases),
      m.evidenceCases
        ? m.opened + " of " + m.evidenceCases + " eligible cases"
        : "No eligible cases",
    ],
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(([label, value, detail]) => (
          <Card key={label} className="p-4">
            <h2 className="text-sm font-medium">{label}</h2>
            <p className="my-1 font-display text-3xl tabular-nums">{value}</p>
            <p className="text-xs text-muted-foreground">{detail}</p>
          </Card>
        ))}
      </div>
      <Card className="space-y-3 p-4 sm:p-6">
        <h2 className="font-display text-xl">Moderator activity</h2>
        <p className="text-sm text-muted-foreground">
          Read each fraction against its sample size. Case severity and small
          samples can explain differences. A dash means no eligible decisions.
        </p>
        {!data.moderators.length ? (
          <p role="status">
            No closed reports or decided appeals in this period.
          </p>
        ) : (
          <div
            className="overflow-x-auto"
            role="region"
            aria-label="Moderator metrics"
            tabIndex={0}
          >
            <table className="w-full text-right text-sm tabular-nums max-md:block">
              <caption className="sr-only">
                Review outcomes by moderator in the last {data.days} days
              </caption>
              <thead className="max-md:sr-only">
                <tr className="text-xs text-muted-foreground">
                  {["Moderator", ...columns].map((header) => (
                    <th
                      scope="col"
                      key={header}
                      className="px-3 py-3 first:text-left first:pl-0 font-medium"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="max-md:block">
                {data.moderators.map((row) => (
                  <tr
                    key={JSON.stringify(row.moderator)}
                    className="border-t hover:bg-muted/40 max-md:grid max-md:grid-cols-2 max-md:gap-2 max-md:py-3"
                  >
                    <th
                      scope="row"
                      className="break-words text-left font-medium max-md:col-span-2 md:max-w-48 md:py-3"
                    >
                      {name(row.moderator)}
                    </th>
                    {[
                      row.closed,
                      row.dismissed,
                      ratio(row.lifted, row.decided),
                      ratio(row.overrides, row.guided),
                      ratio(row.explained, row.overrides),
                      ratio(row.opened, row.evidenceCases),
                    ].map((v, i) => (
                      <td
                        key={i}
                        className="max-md:text-left md:whitespace-nowrap md:px-3 md:py-3"
                      >
                        <span
                          aria-hidden="true"
                          className="block text-xs text-muted-foreground md:hidden"
                        >
                          {columns[i]}
                        </span>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <details className="border-t pt-3 text-sm">
          <summary className="cursor-pointer font-medium">
            How these numbers are counted
          </summary>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-muted-foreground">
            <li>
              Closed reports include reviewed and dismissed user and post
              reports, counted once by closure date.
            </li>
            <li>
              Appeals follow the decision date. The rate shows how often a ban
              or suspension was lifted among decided appeals, attributed to the
              original moderator. Pending appeals, manual unbans and expired
              appeals without a decision are excluded.
            </li>
            <li>
              Overrides compare the action with the suggestion recorded at the
              time. Explained overrides have a saved reason. Dismissals and
              decisions without guidance are excluded.
            </li>
            <li>
              Evidence opened counts cases where the deciding moderator opened
              the full retained transcript before closure. Only user reports
              with available conversation, automatic or pilot evidence qualify.
              An opening alone cannot establish review quality.
            </li>
            <li>
              Unattributed includes former staff and cases where the original
              moderator cannot be verified.
            </li>
          </ul>
        </details>
      </Card>
    </>
  );
}

function comparisonGroups(decisions: DecisionGroup[]) {
  const groups = new Map<
    string,
    {
      label: string;
      actions: Set<EnforcementAction>;
      rows: Map<string | null, Partial<Record<EnforcementAction, number>>>;
      count: number;
    }
  >();
  for (const d of decisions) {
    const key = d.category + " · " + recommendationLabels[d.recommended];
    if (!groups.has(key))
      groups.set(key, {
        label: key,
        actions: new Set(),
        rows: new Map(),
        count: 0,
      });
    const group = groups.get(key)!;
    const row = group.rows.get(d.moderator) ?? {};
    row[d.applied] = (row[d.applied] ?? 0) + d.count;
    group.rows.set(d.moderator, row);
    group.actions.add(d.applied);
    group.count += d.count;
  }
  return Array.from(groups.values()).sort(
    (a, b) =>
      b.actions.size - a.actions.size ||
      b.count - a.count ||
      a.label.localeCompare(b.label)
  );
}

function Comparisons({ decisions }: { decisions: DecisionGroup[] }) {
  const [choice, select] = useState("");
  const groups = comparisonGroups(decisions);
  const comparable = groups.filter((g) => g.count > 1);
  const mixed = comparable.filter((g) => g.actions.size > 1).length;
  const current = groups.find((group) => group.label === choice) ?? groups[0];
  return (
    <Card className="space-y-4 p-4 sm:p-6">
      <h2 className="font-display text-xl">Decisions on similar reports</h2>
      {!current ? (
        <p className="text-sm text-muted-foreground">
          No decisions with recorded guidance in this period.
        </p>
      ) : (
        <>
          <p className="text-sm">
            {comparable.length > 1
              ? mixed +
                " of " +
                comparable.length +
                " groups had different outcomes."
              : comparable.length === 0
              ? "Each group has only one decision so far."
              : mixed
              ? "The only group with multiple decisions had different outcomes."
              : "The only group with multiple decisions had the same outcome each time."}{" "}
            Each group shares a category and recommendation. Evidence can
            justify different actions.
          </p>
          <label className="grid max-w-lg gap-1 text-sm font-medium">
            Category and recommendation
            <select
              className="w-full min-w-0 rounded-md border bg-background p-2"
              value={current.label}
              onChange={(e) => select(e.target.value)}
            >
              {groups.map((g) => (
                <option key={g.label} value={g.label}>
                  {g.label} ({g.count})
                  {g.actions.size > 1 ? " · Mixed outcomes" : ""}
                </option>
              ))}
            </select>
          </label>
          <ul aria-label="Actions taken by moderator">
            {Array.from(current.rows, ([moderator, counts]) => {
              const total = actions.reduce(
                (sum, key) => sum + (counts[key] ?? 0),
                0
              );
              return (
                <li
                  key={JSON.stringify(moderator)}
                  className="grid gap-2 border-t py-3 text-sm md:grid-cols-[12rem_1fr]"
                >
                  <div className="break-words font-medium">
                    {name(moderator)}{" "}
                    <span className="text-muted-foreground">· {total}</span>
                  </div>
                  <div>
                    <div
                      className="flex h-2 overflow-hidden rounded-full bg-muted"
                      aria-hidden="true"
                    >
                      {actions.map((key) => (
                        <span
                          key={key}
                          className={colors[key]}
                          style={{
                            width: (100 * (counts[key] ?? 0)) / total + "%",
                          }}
                        />
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {actions.map((key) => (
                        <span
                          key={key}
                          className="inline-flex items-center gap-1.5"
                        >
                          <span
                            className={"size-2 rounded-full " + colors[key]}
                            aria-hidden="true"
                          />
                          {outcomes[key]} {counts[key] ?? 0}
                        </span>
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

export default function ModeratorAccountability() {
  const [days, setDays] = useState<AccountabilityWindow>("30");
  const query = useQuery({
    queryKey: [endpoint, days],
    queryFn: async () =>
      (
        await apiRequest("GET", endpoint + "?days=" + days)
      ).json() as Promise<Accountability>,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return (
    <section className="space-y-4" aria-labelledby="accountability-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="accountability-heading" className="font-display text-2xl">
            Moderator accountability
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Super admins only · Views are logged
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Reporting period"
            className="rounded-md border bg-background p-2 text-sm"
            value={days}
            onChange={(event) =>
              setDays(event.target.value as AccountabilityWindow)
            }
          >
            {accountabilityWindows.map((window) => (
              <option key={window} value={window}>
                Last {window} days
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className="mr-2 size-4" aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>
      {query.isError ? (
        <p role="alert">
          Could not load accountability data. Refresh to try again.
        </p>
      ) : !query.data ? (
        <p role="status">Loading review outcomes…</p>
      ) : (
        <>
          <Overview data={query.data} />
          <Comparisons key={days} decisions={query.data.decisions} />
          <p className="text-xs text-muted-foreground">
            Updated{" "}
            <time dateTime={query.data.asOf}>
              {new Date(query.data.asOf).toLocaleString()}
            </time>
          </p>
        </>
      )}
    </section>
  );
}
