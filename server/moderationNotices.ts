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

const NOTICE_TEXT: Record<"warn" | "restrict", (reason: string) => string> = {
  warn: (reason) =>
    `⚠️ You've received a warning from the moderation team: ${reason}. Repeated violations can lead to restrictions or a ban. Please review the community guidelines in the Terms of Service.`,
  restrict: (reason) =>
    `🚫 Your account has been temporarily restricted: ${reason}. For the next 72 hours you can only message people who have messaged you first. Repeated violations can lead to a ban.`,
};

/** Persist a SupportBot DM + push it if the user is online. Never throws. */
export async function sendModerationNotice(userId: string, action: "warn" | "restrict", reason: string): Promise<void> {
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
