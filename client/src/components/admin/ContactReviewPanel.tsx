import {EvidencePurpose} from "./SafeguardControls";
import {evidenceRequired} from "@shared/moderationSafeguards";
import { useState } from "react";
import type { ContactReview } from "@shared/moderation";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";

export type EvidenceMessage = {
  id: string;
  senderId: string;
  content: string;
  messageCreatedAt: string;
};

type Subject = { id: string; username: string };

export function EvidenceTranscript({
  messages,
  subject,
  peer,
}: {
  messages: EvidenceMessage[];
  subject: Subject;
  peer: string;
}) {
  return (
    <div className="mt-2 max-h-64 overflow-y-auto rounded border p-2 space-y-1">
      {messages.length === 0 && (
        <p className="font-mono text-[11px] text-muted-foreground">
          No evidence captured — the snapshot may have failed at filing time.
        </p>
      )}
      {messages.map((m) => (
        <div
          key={m.id}
          className={
            m.senderId === subject.id
              ? "text-destructive"
              : "text-muted-foreground"
          }
        >
          <span className="font-mono text-[10px] mr-2">
            {new Date(m.messageCreatedAt).toLocaleString()}
          </span>
          <span className="font-semibold mr-1">
            {m.senderId === subject.id ? subject.username : peer}:
          </span>
          {m.content}
        </div>
      ))}
    </div>
  );
}

export function ContactReviewPanel({
  reportId,
  subject,
}: {
  reportId: string;
  subject: Subject;
}) {
  const path = "/api/admin/reports/" + reportId + "/contact-review";
  const [summary, setSummary] = useState<ContactReview>();
  const [other, setOther] = useState<{
    id: string;
    messages: EvidenceMessage[];
  }>();
  const [purposeId,setPurposeId]=useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");

  async function run(action: "compare" | "view" | "limit", id?: string) {
    setPurposeId(undefined);
    setBusy(true);
    setError("");
    setConfirmed(false);
    try {
      if (action === "limit" && summary && other && confirmed) {
        const response = await apiRequest("POST", path, {
          otherId: other.id,
          confirmedSeparateConcerns: true,
        });
        const { until } = await response.json();
        setSummary({ ...summary, used: true, limitedUntil: until });
      } else if (action === "view" && id) {
        setOther(undefined);
        const response = await apiRequest(
          "GET",
          "/api/admin/reports/" + id + "/evidence"
        );
        setOther({ id, messages: (await response.json()).evidence });
      } else if (action === "compare") {
        setOther(undefined);
        setSummary(undefined);
        const response = await apiRequest("GET", path);
        setSummary(await response.json());
      }
    } catch (error) {
      setOther(undefined);
      if(action==="view" && id && error instanceof Error && error.message==="403: "+evidenceRequired){
        setPurposeId(id);
        return;
      }
      setError(
        "Comparison unavailable. Reopen current evidence on pending cases from the past 30 days and check for an existing limit."
      );
    } finally {
      setBusy(false);
    }
  }

  const selected = summary?.related.find((r) => r.id === other?.id);
  return (
    <section className="mt-3 space-y-3 rounded-md border p-3 text-sm">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => run("compare")}
      >
        {summary ? "Refresh comparison" : "Compare conversations"}
      </Button>
      {error && <p role="alert">{error}</p>}
      {summary && (
        <>
          <p className="font-semibold">
            {summary.conversations} distinct{" "}
            {summary.conversations === 1 ? "conversation" : "conversations"}{" "}
            with pending concerns in 30 days
          </p>
          <p>
            Age questions reached {summary.ageQuestions} distinct accounts
            outside the friends list in the last 500 outgoing texts within 30
            days. This count alone does not establish misconduct.
          </p>
          {summary.limitedUntil ? (
            <p role="status" className="rounded bg-amber-500/10 p-2">
              New contact and posting limited until{" "}
              {new Date(summary.limitedUntil).toLocaleString()} at the latest.
              Resolving either supporting report ends this limit.
            </p>
          ) : (
            summary.used && (
              <p>This report has already supported a temporary limit.</p>
            )
          )}
          {summary.related.length > 0 && (
            <div className="space-y-2">
              <p>
                Review another exchange with a different participant. Check who
                said what, any age corrections, and attempts to disengage or
                report.
              </p>
              {summary.conversations > 21 && (
                <p>Showing up to 20 other conversations.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {summary.related.map((r) => (
                  <Button
                    key={r.id}
                    variant="outline"
                    size="sm"
                    className="whitespace-normal h-auto text-left"
                    disabled={busy}
                    aria-pressed={r.id === other?.id}
                    onClick={() => run("view", r.id)}
                  >
                    {r.automatic ? "Automatic flag" : "Member report"} ·{" "}
                    {new Date(r.opened).toLocaleString()} · #{r.id.slice(0, 6)}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {purposeId && <EvidencePurpose key={purposeId} reportId={purposeId} onCancel={()=>setPurposeId(undefined)}
            onLoaded={messages=>{setOther({id:purposeId,messages});setPurposeId(undefined);}}/>}
          {selected && other && (
            <>
              <h4 className="font-semibold">
                Other exchange · #{selected.id.slice(0, 6)}
              </h4>
              <EvidenceTranscript
                messages={other.messages}
                subject={subject}
                peer="Other participant"
              />
              {!summary.limitedUntil &&
                !summary.used &&
                !selected.used &&
                other.messages.length > 0 && (
                  <>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        disabled={busy}
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      I reviewed both exchanges and found credible evidence of
                      inappropriate contact involving a possible minor in each.
                    </label>
                    <p>
                      Both cases stay open. This limits new conversations,
                      friend requests, challenges to other players, posts and
                      comments. Existing replies remain possible unless
                      separately restricted.
                    </p>
                    <Button
                      disabled={busy || !confirmed}
                      onClick={() => run("limit")}
                    >
                      Limit new contact for 24 hours
                    </Button>
                  </>
                )}
            </>
          )}
        </>
      )}
    </section>
  );
}
