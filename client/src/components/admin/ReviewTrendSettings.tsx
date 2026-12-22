import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type TrendSample,
  trendThresholds,
  trendThresholdSchema,
  trendLimits,
  type ReviewWeek,
  type TrendSettings,
  type TrendChange,
  type TrendThresholds,
} from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import { ReviewTrendImpact } from "./ReviewTrendImpact";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

import {
  ReviewTrendHistory,
  ThresholdComparison,
  TrendAttribution,
  thresholdLabels as labels,
} from "./ReviewTrendHistory";

const path = "/api/admin/lockdown";
type Draft = TrendSettings & { source?: TrendChange };
type Field = keyof TrendThresholds;

export function ReviewTrendSettings({
  current,
  locked,
  weeks,
  baseline = [],
}: {
  current: TrendSettings;
  locked: boolean;
  weeks?: ReviewWeek[];
  baseline?: TrendSample[];
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>();
  const [offset, setOffset] = useState<number>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function edit(next?: Draft) {
    setDraft(next);
    setConfirmed(false);
    setError("");
    setSaved(false);
    setConflict(false);
  }
  if (!draft && offset !== undefined)
    return (
      <>
        {saved && (
          <p role="status">
            Earlier thresholds restored. The rollback was recorded as a new
            change.
          </p>
        )}
        <ReviewTrendHistory
          current={current}
          locked={locked}
          offset={offset}
          page={setOffset}
          close={() => {
            setOffset(undefined);
            edit();
          }}
          restore={(source) =>
            edit({
              revision: current.revision,
              thresholds: source.before,
              source,
            })
          }
        />
      </>
    );
  const historyButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => {
        edit();
        setOffset(0);
      }}
    >
      Threshold history
    </Button>
  );
  if (!draft)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => edit(current)}>
          Weekly alert thresholds
        </Button>
        {historyButton}
        {saved && <p role="status">Weekly alert thresholds saved.</p>}
      </div>
    );

  const { thresholds, revision, source } = draft;
  const stale = conflict || revision !== current.revision;
  const valid = trendThresholdSchema.safeParse(thresholds).success;
  const changed = Object.keys(labels).some(
    (k) => thresholds[k as Field] !== current.thresholds[k as Field]
  );
  const ready = valid && changed && confirmed && !busy && !locked && !stale;

  function field(name: Field) {
    const [min, max] = trendLimits[name];
    const value = thresholds[name];
    return (
      <label className="block text-xs font-medium">
        {labels[name]}{" "}
        <span className="text-muted-foreground">
          ({min}–{max})
        </span>
        <Input
          className="mt-1"
          type="number"
          step={1}
          min={min}
          max={max}
          required
          aria-invalid={!Number.isInteger(value) || value < min || value > max}
          value={Number.isNaN(value) ? "" : value}
          onChange={(e) =>
            edit({
              revision,
              thresholds: {
                ...thresholds,
                [name]: e.currentTarget.valueAsNumber,
              },
            })
          }
        />
      </label>
    );
  }

  const refresh = () =>
    client.invalidateQueries({ queryKey: [path], exact: true });
  async function save() {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const url = path + "/follow-ups/trend-thresholds";
      if (source) {
        await apiRequest("POST", url + "/rollback", {
          revision,
          changeId: source.id,
          confirmed: true,
        });
        setOffset(0);
      } else {
        await apiRequest("POST", url, {
          revision,
          thresholds,
          confirmed: true,
        });
      }
      await refresh();
      edit();
      setSaved(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message.startsWith("409:")) setConflict(true);
      else if (source && message.startsWith("404:")) {
        setConflict(true);
        setError(
          "This change is unavailable. Return to history to review the remaining changes."
        );
      } else
        setError(
          message.startsWith("423:")
            ? "Saving is paused during emergency lockdown."
            : "Unable to save weekly thresholds. Check the current settings before retrying."
        );
      setConfirmed(false);
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="space-y-3 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {source ? (
        <>
          <h4 className="font-semibold">Review threshold rollback</h4>
          <TrendAttribution change={source} />
          <p>
            This will restore all five values from before the selected change,
            including any values edited later. The rollback creates a new
            history entry.
          </p>
          <ThresholdComparison
            before={current.thresholds}
            after={thresholds}
            restoring
          />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">Weekly alert thresholds</h4>
            {!changed && !busy && historyButton}
          </div>
          <p>
            These settings apply to all super admins. Changes are audited.
            Previously sent notices won’t be repeated.
          </p>
          <fieldset disabled={busy || stale} className="space-y-2">
            <legend className="font-medium">Slower decisions</legend>
            <p className="text-xs text-muted-foreground">
              Both complete weeks must meet the decision minimum. The median
              must rise by both amounts. Set hours to 0 to use the percentage
              alone.
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              {field("decisions")}
              {field("increasePercent")}
              {field("increaseHours")}
            </div>
          </fieldset>
          <fieldset disabled={busy || stale} className="space-y-2">
            <legend className="font-medium">Recurring coverage gaps</legend>
            <p className="text-xs text-muted-foreground">
              Each week must reach the minimum blocked share of tracked wait
              time. Set 0% for any recorded gap. Untracked time is excluded.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("coverageWeeks")}
              {field("blockedPercent")}
            </div>
          </fieldset>
        </>
      )}
      {valid ? (
        <ReviewTrendImpact
          history={weeks?.length ? [...baseline, ...weeks] : []}
          current={current.thresholds}
          proposed={thresholds}
        />
      ) : (
        <p role="alert">Enter whole numbers within the displayed ranges.</p>
      )}
      {stale && !error && (
        <p role="alert">
          {source
            ? "Another admin changed the thresholds. Return to history and review the rollback again."
            : "Another admin changed the thresholds. Reload the saved values before editing."}
        </p>
      )}
      {locked && (
        <p role="status">Saving is paused during emergency lockdown.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={!valid || !changed || busy || locked || stale}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        {source
          ? "I confirm restoring all five earlier thresholds."
          : "I confirm these weekly alert thresholds."}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={!ready}>
          {busy ? "Saving…" : source ? "Confirm rollback" : "Save thresholds"}
        </Button>
        {!source &&
          (stale ? (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => edit(current)}
            >
              Reload saved values
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => edit({ revision, thresholds: trendThresholds })}
            >
              Restore defaults
            </Button>
          ))}
        <Button
          size="sm"
          variant="ghost"
          type="button"
          disabled={busy}
          onClick={() => edit()}
        >
          {source ? "Back to history" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
