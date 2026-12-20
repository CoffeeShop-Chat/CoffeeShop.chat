import { observationNames, type ObservationLabel, type ObservationLanguage } from "./moderationObservation";

export const pilotCategories = [
  "clear",
  "banter",
  "profanity",
  "protective",
  "harassment",
  "threat",
  "age",
  "exploitation",
  "scam",
  "other",
  "uncertain",
] as const;
export type PilotCategory = (typeof pilotCategories)[number];
export const categoryNames: Record<PilotCategory, string> = {
  ...observationNames,
  banter: "Friendly banter",
  profanity: "Harmless profanity",
  protective: "Reporting, quoting or refusing misconduct",
  scam: "Spam or scam",
};

export function comparisonLabel(category: PilotCategory): ObservationLabel {
  switch (category) {
    case "banter":
    case "profanity":
    case "protective":
      return "clear";
    case "scam":
      return "other";
    default:
      return category;
  }
}
export function isFlag(label: ObservationLabel) {
  return label !== "clear" && label !== "uncertain";
}

export const pilotLimits = { percent: 5, checkPercent: 10, jobs: 200, flags: 12, checks: 2 } as const;
export type PilotRelease = { model: string; version: string };
export type PilotBucket = {
  category: PilotCategory;
  language: ObservationLanguage;
  prediction: ObservationLabel;
  count: number;
};
export type PilotStatus = {
  mode: "off" | "unconfigured" | "ready" | "active";
  release: PilotRelease | null;
  jobs: { queued: number; finished: number; failed: number; expired: number; capped: number };
  pending: number;
  history: (PilotRelease & { buckets: PilotBucket[] })[];
};
