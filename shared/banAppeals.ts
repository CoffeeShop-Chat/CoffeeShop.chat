export const appealPolicies = [
  "standard",
  "age",
  "child_safety",
  "legacy",
] as const;
export type AppealPolicy = (typeof appealPolicies)[number];

export function reportAppealPolicy(report: {
  contextType: string;
  reasons: string[];
}): AppealPolicy {
  const { reasons, contextType } = report;
  if (
    reasons.some((reason) =>
      [
        "Child abuse or exploitation",
        "Inappropriate contact with minors",
      ].includes(reason)
    ) ||
    (contextType === "auto" &&
      /csae|^safety: (grooming|exploitation)/.test(reasons[0] ?? ""))
  )
    return "child_safety";
  if (
    reasons.includes("Suspected underage account") ||
    (contextType === "auto" && /^safety: age_/.test(reasons[0] ?? ""))
  )
    return "age";
  return "standard";
}

export type MyBan = {
  policy: AppealPolicy;
  version: string;
  expiresAt: string | null;
  status: "available" | "pending" | "upheld";
};
export type AppealRow = {
  id: string;
  username: string;
  submittedAt: string;
  expiresAt: string | null;
};
export type AppealDetail = AppealRow & {
  userId: string;
  statement: string;
  reason: string;
  bannedAt: string;
  review: "independent" | "solo" | "blocked";
};

export const pendingAppealMessage =
  "Your appeal is waiting for a moderator. Check status here for an update.";
export function appealMessage(ban: MyBan) {
  if (ban.policy === "child_safety")
    return "This ban falls under the child safety policy and is not eligible for appeal.";
  if (ban.policy === "age")
    return "If you believe the age decision was mistaken, contact safety@coffeeshop.chat. Do not send identity documents.";
  if (ban.policy !== "standard")
    return "For questions about review eligibility, contact appeals@coffeeshop.chat. Child safety exclusions still apply.";
  if (ban.status === "pending") return pendingAppealMessage;
  if (ban.status === "upheld")
    return "A moderator reviewed your appeal and upheld this ban. For questions, contact appeals@coffeeshop.chat.";
  return "You can submit one appeal for this ban. Explain what happened and why you think the decision was mistaken. Do not include identity documents, contact details or private chat excerpts.";
}
