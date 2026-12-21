export const auditMaxDays = 90;
export const auditMaxRows = 10_000;
export const auditSources = [
  "all",
  "actions",
  "signIns",
  "suspensions",
] as const;
export type AuditSource = (typeof auditSources)[number];
export type AuditRange = { from: string; to: string };
export type AuditFilters = AuditRange & {
  administrator?: string;
  source: AuditSource;
};
export type AuditSummary = {
  userId: string;
  username: string;
  actions: number;
  signIns: number;
  suspensions: number;
};

export function auditDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}
export function auditRangeValid({ from, to }: AuditRange) {
  return (
    from >= "0001-01-01" &&
    from <= to &&
    to <= auditDay() &&
    Date.parse(to) - Date.parse(from) < auditMaxDays * 86400000
  );
}
export function auditFileName({ from, to }: AuditRange) {
  return "security-audit-" + from + "-to-" + to + ".csv";
}
