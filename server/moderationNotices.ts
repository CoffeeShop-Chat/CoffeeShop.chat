import { storage } from "./storage";
import { moderationNoticeText, type ModerationNoticeAction } from "./moderationNoticeText";

/**
 * Moderation notices are DMs from the existing SupportBot (spec §4.3) — no new
 * notification surface. DI'd send fn avoids a routes.ts import cycle
 * (mirrors the voiceNoteDeps pattern).
 */
let sendFn: ((userId: string, payload: unknown) => boolean) | null = null;

export function initModerationNotices(deps: { send: (userId: string, payload: unknown) => boolean }): void {
  sendFn = deps.send;
}

/** Persist a SupportBot DM + push it if the user is online. Never throws. */
export async function sendModerationNotice(userId: string, action: ModerationNoticeAction, reason: string): Promise<void> {
  try {
    const supportBot = await storage.getBotUser("supportbot");
    if (!supportBot) {
      console.error("sendModerationNotice: SupportBot not found");
      return;
    }
    const message = await storage.createMessage({
      senderId: supportBot.id,
      receiverId: userId,
      content: moderationNoticeText(action, reason),
    });
    sendFn?.(userId, {
      type: "newMessage",
      message: { ...message, sender: { id: supportBot.id, username: "SupportBot" } },
    });
  } catch (error) {
    console.error("sendModerationNotice failed:", error);
  }
}
