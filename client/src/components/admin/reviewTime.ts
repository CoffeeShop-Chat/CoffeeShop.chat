import { longReviewHours, type ReviewQueue } from "@shared/incidentFollowUps";

export const queueTitles: Record<ReviewQueue, string> = {
  atRisk: "At-risk follow-ups · Earliest deadline first",
  pending: "Pending reviews · Oldest first",
  escalated: "Escalated reviews · Oldest first",
  uncovered: "Blocked reviews · Oldest first",
  slowApprovals: "Approvals taking " + longReviewHours + "h or more",
  repeated: "Tasks returned at least twice",
};

export function reviewDuration(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 60) return "<1 min";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return hours + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "");
  return (
    Math.floor(hours / 24) + "d" + (hours % 24 ? " " + (hours % 24) + "h" : "")
  );
}

export function weeklyDuration(seconds: number) {
  return seconds < 60 ? seconds + "s" : reviewDuration(seconds);
}
