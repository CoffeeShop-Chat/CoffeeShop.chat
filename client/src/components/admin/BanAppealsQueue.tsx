import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ChevronRight, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import type { AppealDetail, AppealRow } from "@shared/banAppeals";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { RiskTimeline } from "./RiskTimeline";

const path = "/api/admin/ban-appeals";
const date = (value: string) => new Date(value).toLocaleString();

function Review({
  id,
  close,
}: {
  id: string;
  close: (message?: string) => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [solo, setSolo] = useState(false);
  const query = useQuery({
    queryKey: [path, id],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async () =>
      (
        await apiRequest("GET", path + "/" + id)
      ).json() as Promise<AppealDetail>,
  });
  const decide = useMutation({
    mutationFn: async (outcome: "lifted" | "upheld") =>
      apiRequest("POST", path + "/" + id + "/decision", {
        outcome,
        confirmReview: confirmed,
        solo,
      }),
    onSuccess: (_, outcome) =>
      close(
        outcome === "lifted"
          ? "Ban lifted. Other restrictions remain unchanged."
          : "Ban upheld."
      ),
  });
  const row = query.data;
  const ready =
    confirmed &&
    !decide.isPending &&
    (row?.review === "independent" || (row?.review === "solo" && solo));
  function submit(outcome: "lifted" | "upheld") {
    if (
      ready &&
      window.confirm(
        outcome === "lifted"
          ? "Lift this ban now? Other holds and restrictions will remain in effect."
          : "Uphold this ban? The account holder cannot submit another appeal for this ban."
      )
    )
      decide.mutate(outcome);
  }
  return (
    <Card className="space-y-5 p-5">
      <Button
        size="sm"
        variant="outline"
        disabled={decide.isPending}
        onClick={() => close()}
      >
        Back to appeals
      </Button>
      {query.isLoading && <p role="status">Loading appeal…</p>}
      {query.isError && (
        <p role="alert">
          Appeal unavailable. Return to the queue to check for changes.
        </p>
      )}
      {row && (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xl font-display break-all">{row.username}</h2>
            <RiskTimeline userId={row.userId} username={row.username} />
          </div>
          <section className="space-y-2">
            <h3 className="font-semibold">Original ban</h3>
            <p className="text-sm text-muted-foreground">
              {date(row.bannedAt)} ·{" "}
              {row.expiresAt ? "Ends " + date(row.expiresAt) : "Permanent"}
            </p>
            <p className="whitespace-pre-wrap break-words">{row.reason}</p>
          </section>
          <section className="space-y-2 rounded-lg bg-muted p-4">
            <h3 className="font-semibold">Account holder’s statement</h3>
            <p className="text-sm text-muted-foreground">
              {date(row.submittedAt)}
            </p>
            <p dir="auto" className="whitespace-pre-wrap break-words">
              {row.statement}
            </p>
          </section>
          {row.review === "blocked" ? (
            <p role="status">A different moderator must decide this appeal.</p>
          ) : (
            <>
              <p className="text-sm">
                Review the original evidence and the appeal together. The
                statement is removed when you decide.
              </p>
              {row.review === "solo" && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={solo}
                    onChange={(e) => setSolo(e.target.checked)}
                  />
                  I issued this ban and am the only administrator. Record this
                  exception.
                </label>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I have reviewed the appeal and the basis for the ban.
              </label>
              <div className="flex flex-wrap gap-2">
                <Button disabled={!ready} onClick={() => submit("lifted")}>
                  Lift ban
                </Button>
                <Button
                  variant="outline"
                  disabled={!ready}
                  onClick={() => submit("upheld")}
                >
                  Uphold ban
                </Button>
              </div>
              {decide.isError && (
                <p role="alert">
                  Couldn’t confirm the decision. Return to the queue before
                  trying again.
                </p>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}

export default function BanAppealsQueue() {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: [path, offset],
    gcTime: 0,
    staleTime: 0,
    retry: false,
    enabled: !selected,
    refetchInterval: 30000,
    queryFn: async () =>
      (await apiRequest("GET", path + "?offset=" + offset)).json() as Promise<{
        items: AppealRow[];
        more: boolean;
      }>,
  });
  if (selected)
    return (
      <Review
        key={selected}
        id={selected}
        close={(notice) => {
          setSelected("");
          setMessage(notice ?? "");
          if (notice && offset && query.data?.items.length === 1)
            setOffset(offset - 20);
        }}
      />
    );
  return (
    <Card className="space-y-3 p-5">
      <div className="flex justify-between gap-2">
        <h1 className="text-2xl font-display">Ban appeals</h1>
        <Button
          size="sm"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className="mr-1 size-4" />
          Refresh
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Pending appeals, oldest first. Opening an appeal records your review in
        the audit log.
      </p>
      {message && <p role="status">{message}</p>}
      {query.isLoading && <p>Loading appeals…</p>}
      {query.isError && (
        <p role="alert">Couldn’t refresh appeals. Try again.</p>
      )}
      {query.isSuccess && !query.data.items.length && (
        <p>
          {offset
            ? "No more appeals on this page."
            : "No appeals awaiting review."}
        </p>
      )}
      {query.data?.items.map((row) => (
        <button
          key={row.id}
          className="flex w-full items-center gap-3 border-t py-3 text-left hover:bg-muted"
          onClick={() => setSelected(row.id)}
        >
          <span className="flex-1 break-all font-medium">{row.username}</span>
          <span className="text-right text-sm">
            {date(row.submittedAt)}
            <span className="block text-xs text-muted-foreground">
              {row.expiresAt
                ? "Ban ends " + date(row.expiresAt)
                : "Permanent ban"}
            </span>
          </span>
          <ChevronRight className="size-4" />
        </button>
      ))}
      {(offset > 0 || query.data?.more) && (
        <div className="flex justify-between">
          <Button
            size="sm"
            disabled={!offset}
            onClick={() => setOffset(offset - 20)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            disabled={!query.data?.more}
            onClick={() => setOffset(offset + 20)}
          >
            Next
          </Button>
        </div>
      )}
    </Card>
  );
}
