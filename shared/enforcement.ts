export const recommendationLabels = {
  warn_user: "Warning",
  restrict_user: "72-hour restriction",
  suspend_user: "7-day suspension",
  ban_user: "Permanent ban review",
} as const;

export type EnforcementAction = keyof typeof recommendationLabels;
export type Guidance = {
  category: string;
  prior: number;
  recommended: EnforcementAction;
};

// Only a stale-view check. The server always computes the actual recommendation.
export function guidanceKey(guidance?: Guidance) {
  return guidance
    ? [guidance.category, guidance.prior, guidance.recommended].join("/")
    : null;
}

export function needsOverride(
  guidance: Guidance | undefined,
  action: string | null
) {
  return (
    !!guidance &&
    !!action &&
    action !== "dismiss" &&
    action !== "escalate" &&
    action !== guidance.recommended
  );
}
