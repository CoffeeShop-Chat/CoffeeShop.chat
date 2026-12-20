import { reportAppealPolicy } from "@shared/banAppeals";
import { recommendationLabels, type Guidance } from "@shared/enforcement";
import { confirmedHistoryDays, type CaseWork } from "@shared/moderation";

export function ReportGuidance({
  report,
}: {
  report: {
    contextType?: string;
    reasons: string[];
    work?: CaseWork;
    guidance?: Guidance;
  };
}) {
  const { guidance, work } = report;
  if (report.contextType === "pilot") return null;
  if (
    reportAppealPolicy({
      contextType: report.contextType ?? "post",
      reasons: report.reasons,
    }) === "child_safety"
  ) {
    return (
      <div className="rounded-lg border border-warn/50 p-3 text-sm">
        <p className="font-semibold text-warn-text">
          Urgent child-safety review
        </p>
        <p>
          Review the evidence immediately.{" "}
          {work?.secondReview
            ? "A different moderator must complete the review."
            : work?.canEscalate
            ? "Request second review now so another moderator can assess the case."
            : "Follow the child-safety escalation procedure. Act on verified evidence."}
        </p>
      </div>
    );
  }
  if (!guidance) return null;
  const { category, prior, recommended } = guidance;
  return (
    <div className="rounded-lg border bg-muted/30 p-3 text-sm">
      <p className="font-semibold">
        Suggested if confirmed · {recommendationLabels[recommended]}
      </p>
      <p>
        {category} · {prior} prior confirmed {prior === 1 ? "case" : "cases"} in{" "}
        {confirmedHistoryDays} days
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Check this report independently. Dismiss it if unsupported.
      </p>
    </div>
  );
}
