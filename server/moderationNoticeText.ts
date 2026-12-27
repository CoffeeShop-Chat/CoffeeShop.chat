// The words of the SupportBot notices a moderator's action sends. Pure, so the
// wording is unit-tested (tests/unit/restrictionWording.test.ts).

export type ModerationNoticeAction = "warn" | "restrict" | "signup_review" | "contact_review";

/**
 * The reasons of a report as they read inside a sentence. Stored reasons are
 * the report form's own labels behind "Report: "; the catch-all label and its
 * form hint ("Something else (please explain below)") say nothing to the
 * person receiving the notice, so they are left out.
 */
export function noticeReason(reason: string): string {
  return reason
    .replace(/^Report:\s*/i, "")
    .split(",")
    .map((part) => part.replace(/\(please explain below\)/i, "").trim())
    .filter((part) => part && !/^something else$/i.test(part))
    .join(", ");
}

const afterReport = (reason: string) => {
  const reasons = noticeReason(reason);
  return reasons ? ` after a report (${reasons}).` : " after a report.";
};

const NOTICE_TEXT: Record<ModerationNoticeAction, (reason: string) => string> = {
  contact_review: () =>
    "A moderator has limited new conversations, friend requests, challenges to other players, posts and comments for up to 24 hours during a safety review. You can still reply to people who have contacted you unless another restriction applies. If something is wrong, contact safety@coffeeshop.chat.",
  signup_review: () =>
    "We limited new conversations, friend requests, duel challenges, posts and comments for up to one hour while we review a possible link to a banned account. You can still reply to people who contact you. If this was a mistake, contact appeals@coffeeshop.chat. Never send ID documents.",
  warn: (reason) =>
    `⚠️ You've received a warning from the moderation team${afterReport(reason)} Repeated violations can lead to restrictions or a ban. Please review the community guidelines in the Terms of Service.`,
  // Everything a restriction blocks (posts, comments, friend requests, duels
  // with people, new conversations), not only messages.
  restrict: (reason) =>
    `🚫 Your account has been restricted for 72 hours${afterReport(reason)} Until then you can't post, reply to posts, send friend requests or challenge people to duels, and you can message only people who have messaged you first. Repeated violations can lead to a ban.`,
};

export function moderationNoticeText(action: ModerationNoticeAction, reason: string): string {
  return NOTICE_TEXT[action](reason);
}
