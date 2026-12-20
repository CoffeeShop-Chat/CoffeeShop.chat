import { useEffect, useState } from "react";
import type { AgeCheckStatus } from "@shared/moderation";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "./ui/button";

const path = "/api/age-verification";

export function AgeVerification() {
  const [check, setCheck] = useState<AgeCheckStatus | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest("GET", path)
      .then((r) => r.json())
      .then((data) => {
        if (active) setCheck(data.check);
      })
      .catch(() => {
        if (active)
          setError("Couldn’t load review details. Check status to retry.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(action: "start" | "refresh") {
    setBusy(true);
    setError("");
    try {
      const response = await apiRequest(
        "POST",
        path + "/" + action,
        action === "start" ? { continueToProvider: true } : {}
      );
      const data = await response.json();
      setCheck(data.check);
      if (data.url || !data.check.canRefresh) setUrl(data.url || "");
    } catch {
      setError(
        "Couldn’t update the age check. Wait a few seconds and check status again."
      );
    } finally {
      setBusy(false);
    }
  }

  if (!check && !error) return null;
  return (
    <section
      className="space-y-3 rounded-xl border bg-card p-4"
      aria-live="polite"
    >
      {check && (
        <>
          <h2 className="font-semibold">Age verification</h2>
          <p>{check.message}</p>
          {(check.canStart || check.canRefresh) && (
            <p className="text-sm">
              Only continue if you’re 18 or older. Veriff may ask for an ID and
              a selfie on its site. We request an 18+ result. Never send
              documents by chat or email or share your link. You can ask the
              safety team for a manual review instead.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {check.canStart && (
              <Button disabled={busy} onClick={() => run("start")}>
                Create my Veriff link
              </Button>
            )}
            {url && (
              <Button asChild>
                <a href={url} rel="noopener noreferrer" target="_blank">
                  Open Veriff
                </a>
              </Button>
            )}
            {check.canRefresh && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => run("refresh")}
              >
                Check result
              </Button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
