import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import {
  reviewPageSize,
  type FollowUpReview,
  type FollowUpReviewPage,
  type IncidentFollowUp,
} from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { ReviewCoverageHistory } from "./ReviewerCoverage";

function reviewStatus(decision: FollowUpReview["decision"]) {
  if (decision === "approve") return "Approved and closed";
  if (decision === "changes") return "Changes requested";
  return "Awaiting independent review";
}

function Attribution({
  name,
  at,
  label,
}: {
  name: string | null;
  at: string;
  label?: string;
}) {
  return (
    <p className="text-xs text-muted-foreground">
      {label && label + " "}
      {name ?? "Former staff"} ·{" "}
      <time dateTime={at}>{new Date(at).toLocaleString()}</time>
    </p>
  );
}

function ReviewEntry({
  review,
  number,
  selected,
}: {
  review: FollowUpReviewPage["items"][number];
  number: number;
  selected?: boolean;
}) {
  return (
    <li className="space-y-3 border-l border-border pl-4 pb-4 last:pb-0">
      <div className="relative space-y-1">
        <span
          aria-hidden="true"
          className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-muted-foreground"
        />
        <h5
          className={
            selected
              ? "rounded-sm bg-accent px-1 font-semibold text-accent-foreground"
              : "font-medium"
          }
        >
          Submission {number}
          {selected && " · Selected review"}
        </h5>
        <Attribution name={review.submittedBy} at={review.submittedAt} />
        <p className="whitespace-pre-wrap">{review.outcome}</p>
      </div>
      {review.coverage && <ReviewCoverageHistory coverage={review.coverage} />}
      <div className="relative space-y-1">
        <span
          aria-hidden="true"
          className={`absolute -left-[21px] top-1.5 h-2 w-2 rounded-full border border-primary ${
            review.decision ? "bg-primary" : "bg-background"
          }`}
        />
        <p className="font-medium">{reviewStatus(review.decision)}</p>
        {review.reviewedAt && (
          <>
            <Attribution name={review.reviewedBy} at={review.reviewedAt} />
            <p className="whitespace-pre-wrap">{review.note}</p>
          </>
        )}
      </div>
    </li>
  );
}

export function HistoryPage({
  task,
  path,
  selected,
}: {
  task: Pick<IncidentFollowUp, "id" | "revision">;
  path: string;
  selected?: { id: string; submissionNumber: number };
}) {
  const [offset, setOffset] = useState(() =>
    selected
      ? Math.floor((selected.submissionNumber - 1) / reviewPageSize) *
        reviewPageSize
      : 0
  );
  const heading = useRef<HTMLParagraphElement>(null);
  const paging = useRef(false);
  function changePage(next: number) {
    paging.current = true;
    setOffset(next);
  }
  const url = path + "/" + task.id + "/reviews";
  const { data, error, refetch, isFetching } = useQuery<FollowUpReviewPage>({
    queryKey: [url, task.revision, offset],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        revision: task.revision,
        offset: String(offset),
      });
      return (
        await apiRequest("GET", url + "?" + params, undefined, signal)
      ).json();
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (data && paging.current) {
      paging.current = false;
      heading.current?.focus();
    }
  }, [data]);
  if (error) {
    if (/^(404|409):/.test(error.message))
      return (
        <p role="alert">
          This task changed or is unavailable.{" "}
          {selected
            ? "Refresh the weekly list and reopen the review."
            : "Refresh the task list to see the latest review."}
        </p>
      );
    return (
      <div className="space-y-2">
        <p role="alert">Unable to load review history.</p>
        <Button
          size="sm"
          variant="outline"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          Retry history
        </Button>
      </div>
    );
  }
  if (!data) return <p role="status">Loading review history…</p>;
  return (
    <>
      <p
        ref={heading}
        tabIndex={-1}
        className="text-xs text-muted-foreground"
        role="status"
      >
        Oldest first · Page {1 + offset / reviewPageSize}
      </p>
      {!data.items.length && <p>No submissions on this page.</p>}
      <ol className="ml-1 break-words">
        {data.items.map((review, i) => (
          <ReviewEntry
            key={review.id}
            review={review}
            number={1 + offset + i}
            selected={selected?.id === review.id}
          />
        ))}
      </ol>
      {(offset > 0 || data.more) && (
        <div className="flex flex-wrap gap-2">
          {offset > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => changePage(offset - reviewPageSize)}
            >
              Earlier submissions
            </Button>
          )}
          {data.more && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => changePage(offset + reviewPageSize)}
            >
              Later submissions
            </Button>
          )}
        </div>
      )}
    </>
  );
}

export function FollowUpReviews({
  task,
  path,
  editing = false,
}: {
  task: IncidentFollowUp;
  path: string;
  editing?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const { review } = task;
  if (!review) return null;
  return (
    <div className="space-y-1 break-words rounded-md bg-muted p-2">
      <Button
        variant="ghost"
        size="sm"
        className="h-8 px-1"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        <History aria-hidden="true" />
        {expanded ? "Hide review history" : "View review history"}
      </Button>
      <section
        id={id}
        hidden={!expanded}
        aria-label="Review history"
        className="space-y-3 px-1 pb-2"
      >
        {expanded && <HistoryPage path={path} task={task} />}
      </section>
      {(!expanded || editing) && (
        <div className="space-y-1">
          {expanded && (
            <h5 className="border-t pt-2 font-semibold">Latest submission</h5>
          )}
          <p className="font-medium">{reviewStatus(review.decision)}</p>
          <Attribution
            name={review.submittedBy}
            at={review.submittedAt}
            label="Submitted by"
          />
          <p className="whitespace-pre-wrap">{review.outcome}</p>
          {review.reviewedAt && (
            <>
              <div className="border-t pt-2">
                <Attribution
                  name={review.reviewedBy}
                  at={review.reviewedAt}
                  label="Reviewed by"
                />
              </div>
              <p className="whitespace-pre-wrap">{review.note}</p>
            </>
          )}
        </div>
      )}
      {!task.ownerEligible && !review.decision && (
        <p className="text-destructive">
          Request changes before reassigning this task.
        </p>
      )}
    </div>
  );
}
