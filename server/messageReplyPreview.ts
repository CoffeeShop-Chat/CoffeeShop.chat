import type { MessageReplyPreview } from "@shared/schema";

/** Longest quote a client is given, ellipsis included. */
export const REPLY_PREVIEW_LENGTH = 140;

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id a client names as its reply target, or null for anything not shaped like one. */
export function replyTargetId(raw: unknown): string | null {
  return typeof raw === "string" && MESSAGE_ID.test(raw) ? raw : null;
}

/**
 * What a reply shows of the message it answers: one short line. Pure. A voice
 * message is named by its kind only; its sound never rides along in a quote.
 */
export function replyPreview(original: {
  id: string;
  senderId: string;
  content: string;
  messageType: string | null;
}): MessageReplyPreview {
  if (original.messageType === "audio") {
    return { id: original.id, senderId: original.senderId, preview: "", kind: "voice" };
  }
  const line = original.content.replace(/\s+/g, " ").trim();
  const preview = line.length > REPLY_PREVIEW_LENGTH ? `${line.slice(0, REPLY_PREVIEW_LENGTH - 1)}…` : line;
  return { id: original.id, senderId: original.senderId, preview, kind: "text" };
}
