// The same question is put to staff and model. These are descriptions of
// evidence, never actions, queue priorities or conclusions about identity.
export const observationLabels = [
  "clear",
  "age",
  "exploitation",
  "threat",
  "harassment",
  "other",
  "uncertain",
] as const;
export type ObservationLabel = (typeof observationLabels)[number];
export const observationNames: Record<ObservationLabel, string> = {
  clear: "No issue shown",
  age: "Current underage self-disclosure",
  exploitation: "Child exploitation or grooming",
  threat: "Direct threat",
  harassment: "Targeted harassment",
  other: "Other safety concern",
  uncertain: "Insufficient context",
};

export const observationLanguages = [
  "English",
  "Bengali",
  "Banglish",
  "Mixed",
  "Other",
  "Unspecified",
] as const;
export type ObservationLanguage = (typeof observationLanguages)[number];
export type ObservationInput = { judgment: ObservationLabel; language: ObservationLanguage };

export type Comparison = {
  compared: number;
  agreed: number;
  missed: number;
  overflagged: number;
  differentIssue: number;
  abstained: number;
};
export type ObservationStats = {
  model: string;
  version: string;
  queued: number;
  failed: number;
  skipped: number;
  completed: number;
  humanUncertain: number;
  lastSuccess: string | null;
  overall: Comparison;
  disagreements: { judgment: ObservationLabel; prediction: ObservationLabel; count: number }[];
  languages: (Comparison & { language: ObservationLanguage })[];
  categories: (Comparison & { category: ObservationLabel })[];
};
export type ObservationStatus = {
  mode: "off" | "unconfigured" | "enabled";
  stats?: ObservationStats;
};
