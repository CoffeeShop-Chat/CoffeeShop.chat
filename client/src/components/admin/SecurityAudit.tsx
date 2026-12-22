import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import {
  auditDay,
  auditFileName,
  auditMaxDays,
  auditMaxRows,
  auditRangeValid,
  auditSources,
  type AuditSource,
  type AuditSummary,
} from "@shared/securityAudit";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input } from "../ui/input";

const path = "/api/admin/security-audit";
const labels: Record<AuditSource, string> = {
  all: "All events",
  actions: "Admin actions",
  signIns: "Sign-in alerts",
  suspensions: "Inactivity suspensions",
};

export default function SecurityAudit() {
  const [from, setFrom] = useState(() =>
    auditDay(new Date(Date.now() - 6 * 86400000))
  );
  const [to, setTo] = useState(() => auditDay());
  const [administrator, setAdministrator] = useState("");
  const [source, setSource] = useState<AuditSource>("all");
  const [confirmed, confirm] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), []);
  const valid = auditRangeValid({ from, to });
  const q = useQuery<{ administrators: AuditSummary[] }>({
    queryKey: [path, from, to],
    queryFn: async ({ signal }) =>
      (
        await apiRequest(
          "GET",
          path + "?" + new URLSearchParams({ from, to }),
          undefined,
          signal
        )
      ).json(),
    enabled: valid,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  const admins = q.data?.administrators ?? [];
  const selected = admins.filter(
    (row) => !administrator || administrator === row.userId
  );
  const counts = { all: 0, actions: 0, signIns: 0, suspensions: 0 };
  for (const row of selected) {
    counts.actions += row.actions;
    counts.signIns += row.signIns;
    counts.suspensions += row.suspensions;
  }
  counts.all = counts.actions + counts.signIns + counts.suspensions;
  const count = counts[source];
  const loaded = valid && q.isSuccess && !q.isFetching;
  const allowed = loaded && count > 0 && count <= auditMaxRows;
  const ready = allowed && code.length === 6 && confirmed && !busy;
  function reset() {
    setCode("");
    confirm(false);
    setError("");
    setStatus("");
  }
  async function download() {
    if (!ready) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const response = await apiRequest(
        "POST",
        path + "/export",
        {
          from,
          to,
          ...(administrator ? { administrator } : {}),
          source,
          code,
          confirmed,
        },
        controller.signal
      );
      if (!response.headers.get("Content-Type")?.startsWith("text/csv"))
        throw new Error("Unexpected response");
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = auditFileName({ from, to });
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      const rows = Number(response.headers.get("X-Audit-Row-Count")) || count;
      setStatus(
        "Download started for " +
          rows.toLocaleString() +
          (rows === 1 ? " event." : " events.")
      );
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof Error && /^(400|403|409|413|429): /.test(e.message)
            ? e.message.slice(5)
            : "Could not download the report. Refresh the summary and try again with a fresh code."
        );
    } finally {
      setCode("");
      confirm(false);
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Security audit</h2>
        <Button
          size="sm"
          variant="outline"
          disabled={!valid || q.isFetching || busy}
          onClick={() => {
            reset();
            void q.refetch();
          }}
        >
          <RefreshCw className="mr-2 size-4" />
          Refresh counts
        </Button>
      </div>
      <Card className="space-y-4 p-4">
        <fieldset
          disabled={busy}
          className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-4"
        >
          <legend className="sr-only">Report filters</legend>
          <label className="min-w-0 font-medium">
            From (UTC)
            <Input
              className="mt-1 min-w-0 px-2 text-sm"
              type="date"
              max={auditDay()}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                reset();
              }}
            />
          </label>
          <label className="min-w-0 font-medium">
            Through (UTC)
            <Input
              className="mt-1 min-w-0 px-2 text-sm"
              type="date"
              max={auditDay()}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                reset();
              }}
            />
          </label>
          <label className="col-span-2 min-w-0 font-medium">
            Administrator
            <select
              className="mt-1 block h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={administrator}
              disabled={!loaded}
              onChange={(e) => {
                setAdministrator(e.target.value);
                reset();
              }}
            >
              <option value="">All administrators</option>
              {administrator && !selected.length && (
                <option value={administrator}>Selected administrator</option>
              )}
              {admins.map((row) => (
                <option key={row.userId} value={row.userId}>
                  {row.username}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {!valid ? (
          <p role="alert" className="text-destructive">
            Choose a valid range of up to {auditMaxDays} days ending today or
            earlier.
          </p>
        ) : (
          <p className="text-muted-foreground">
            Both dates are included. Choose up to {auditMaxDays} days. The
            administrator filter covers their actions, sign-in alerts and
            automatic suspensions for inactivity.
          </p>
        )}
        {valid &&
          (q.isError ? (
            <p role="alert">
              Could not load the summary. Refresh counts to try again.
            </p>
          ) : !loaded ? (
            <p role="status">Counting events…</p>
          ) : (
            <>
              <fieldset disabled={busy} className="min-w-0">
                <legend className="mb-2 font-semibold">Events to export</legend>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  {auditSources.map((key) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={source === key}
                      className={
                        "flex min-w-0 flex-col items-start gap-1 rounded-lg border p-3 text-left " +
                        (source === key
                          ? "border-primary bg-primary/10 ring-1 ring-primary"
                          : "border-border bg-background hover:bg-muted")
                      }
                      onClick={() => {
                        setSource(key);
                        reset();
                      }}
                    >
                      <span className="text-xl font-semibold tabular-nums">
                        {counts[key].toLocaleString()}
                      </span>
                      <span className="font-medium">{labels[key]}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
              {!count ? (
                <p role="status">
                  No matching events. Change the filters to continue.
                </p>
              ) : count > auditMaxRows ? (
                <p role="alert" className="text-warn-text">
                  The file limit is {auditMaxRows.toLocaleString()} events.
                  Select fewer dates, one administrator or a single event type.
                </p>
              ) : null}
            </>
          ))}
      </Card>
      {allowed && (
        <Card className="space-y-4 p-4">
          <h3 className="font-semibold">
            Download CSV · {count.toLocaleString()}{" "}
            {count === 1 ? "event" : "events"}
          </h3>
          <p className="max-w-3xl text-muted-foreground">
            The file includes UTC timestamps, staff usernames, event and target
            IDs, actions and selected outcomes. Private notes, evidence, email
            addresses and network data are excluded. Counts can change before
            download.
          </p>
          <label className="block font-medium">
            Fresh authenticator code
            <Input
              className="mt-1 max-w-48 font-mono tracking-widest"
              disabled={busy}
              value={code}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => confirm(e.target.checked)}
            />
            I’ll keep this file private. This download is recorded in the audit
            log.
          </label>
          <Button disabled={!ready} onClick={download}>
            <Download className="mr-2 size-4" />
            {busy ? "Preparing file…" : "Download CSV"}
          </Button>
        </Card>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
