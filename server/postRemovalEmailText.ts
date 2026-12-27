// The words of the email an author receives when a moderator removes their
// post. Pure, so the wording is unit-tested (tests/unit/postRemovalEmail.test.ts).
//
// What the email leaves out on purpose: the post's text, the username, who
// reported it and any free text from a report. An email passes through the
// mail provider and sits in an inbox, so it carries only what the author needs
// to know which post is meant: when it was posted.

import { noticeReason } from "./moderationNoticeText";

export interface PostRemovalEmailInput {
  /** When the removed post was published. */
  postedAt: Date | null;
  /** The report form's own labels, when the removal came from a report. */
  reasons?: string[];
  /** Host name of this server, e.g. "coffeeshop.chat". */
  site: string;
  /** The operator's public contact, when the server has one. */
  contact?: string | null;
}

/** "26 December 2026, 14:35 UTC". */
export function postedAtText(postedAt: Date): string {
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(postedAt);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(postedAt);
  return `${date}, ${time} UTC`;
}

export function postRemovalEmailText(input: PostRemovalEmailInput): { subject: string; text: string } {
  const which = input.postedAt ? `the post you published on ${postedAtText(input.postedAt)}` : "one of your posts";
  const reasons = noticeReason((input.reasons ?? []).join(", "));
  const lines = [
    "Hello,",
    "",
    `A moderator on ${input.site} removed ${which}.`,
    reasons ? `It was reported for: ${reasons}.` : "It did not follow the community rules in the Terms of Service.",
    "",
    "Nobody can see the post any more. This message is only to let you know; you do not need to do anything.",
    "",
    input.contact
      ? `If you think this was a mistake, write to ${input.contact} or use Help & Support in the app.`
      : "If you think this was a mistake, use Help & Support in the app.",
    "",
    `You are receiving this because this address is linked to an account on ${input.site}.`,
  ];
  return { subject: `A post of yours was removed on ${input.site}`, text: lines.join("\n") };
}
