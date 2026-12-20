import { useEffect, useState } from "react";
import { appealMessage, type MyBan } from "@shared/banAppeals";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

const path = "/api/ban-appeal";
export function BanAppeal() {
  const [ban, setBan] = useState<MyBan | null>();
  const [statement, setStatement] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    apiRequest("GET", path)
      .then((r) => r.json())
      .then((data) => {
        if (live) setBan(data.ban);
      })
      .catch(() => {
        if (live)
          setError("Could not load appeal status. Check status to retry.");
      });
    return () => {
      live = false;
    };
  }, []);
  async function send() {
    if (!ban || busy) return;
    setError("");
    setBusy(true);
    try {
      await apiRequest("POST", path, {
        version: ban.version,
        statement: statement.trim(),
      });
      setStatement("");
      setBan({ ...ban, status: "pending" });
    } catch {
      setError(
        "Could not confirm submission. Check status before trying again."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4" aria-live="polite">
      <h1 className="font-display text-3xl">Account banned</h1>
      {ban === undefined && !error && <p>Checking appeal status…</p>}
      {ban === null && (
        <p>
          This ban is no longer active. Check status to reload your account.
        </p>
      )}
      {ban && (
        <>
          <p>
            {ban.expiresAt
              ? "Ban ends " + new Date(ban.expiresAt).toLocaleString()
              : "This ban is permanent."}
          </p>
          <p>{appealMessage(ban)}</p>
          {ban.policy === "standard" && ban.status === "available" && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <label className="block font-medium" htmlFor="appeal">
                Your appeal
              </label>
              <Textarea
                id="appeal"
                required
                minLength={10}
                maxLength={1000}
                rows={6}
                disabled={busy}
                value={statement}
                onChange={(e) => setStatement(e.target.value)}
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  {statement.length}/1000 · Minimum 10
                </span>
                <Button
                  type="submit"
                  disabled={busy || statement.trim().length < 10}
                >
                  {busy ? "Submitting…" : "Submit appeal"}
                </Button>
              </div>
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
