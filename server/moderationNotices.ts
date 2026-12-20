import { storage } from "./storage";

/**
 * Moderation notices are DMs from the existing SupportBot (spec §4.3) — no new
 * notification surface. DI'd send fn avoids a routes.ts import cycle
 * (mirrors the voiceNoteDeps pattern).
 */
let sendFn: ((userId: string, payload: unknown) => boolean) | null = null;

export function initModerationNotices(deps: { send: (userId: string, payload: unknown) => boolean }): void {
  sendFn = deps.send;
}

const NOTICE_TEXT: Record<"warn" | "restrict" | "signup_review" | "contact_review", (reason: string) => string> = {
  contact_review: () =>
    "A moderator has limited new conversations, friend requests, challenges to other players, posts and comments for up to 24 hours during a safety review. You can still reply to people who have contacted you unless another restriction applies. If something is wrong, contact safety@coffeeshop.chat.",
  signup_review: () =>
    "We limited new conversations, friend requests, duel challenges, posts and comments for up to one hour while we review a possible link to a banned account. You can still reply to people who contact you. If this was a mistake, contact appeals@coffeeshop.chat. Never send ID documents.",
  warn: (reason) =>
    `⚠️ You've received a warning from the moderation team: ${reason}. Repeated violations can lead to restrictions or a ban. Please review the community guidelines in the Terms of Service.`,
  restrict: (reason) =>
    `🚫 Your account has been temporarily restricted: ${reason}. For the next 72 hours you can only message people who have messaged you first. Repeated violations can lead to a ban.`,
};

/** Persist a SupportBot DM + push it if the user is online. Never throws. */
export async function sendModerationNotice(userId: string, action: "warn" | "restrict" | "signup_review" | "contact_review", reason: string): Promise<void> {
  try {
    const supportBot = await storage.getBotUser("supportbot");
    if (!supportBot) {
      console.error("sendModerationNotice: SupportBot not found");
      return;
    }
    const message = await storage.createMessage({
      senderId: supportBot.id,
      receiverId: userId,
      content: NOTICE_TEXT[action](reason),
    });
    sendFn?.(userId, {
      type: "newMessage",
      message: { ...message, sender: { id: supportBot.id, username: "SupportBot" } },
    });
  } catch (error) {
    console.error("sendModerationNotice failed:", error);
  }
}
