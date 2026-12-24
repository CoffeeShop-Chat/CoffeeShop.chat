import type {Message, MessageReplyPreview} from '../types/schema';

/**
 * Replying to one particular message: the rules and the words. Pure, no native
 * imports. The quote a reply shows is built by the server from the stored
 * original; the app sends only the id of the message being answered.
 */

/** How far a bubble must be dragged to the right before letting go starts a reply. */
export const SWIPE_REPLY_DISTANCE = 56;
/** The furthest a bubble follows the finger. */
export const SWIPE_REPLY_MAX = 72;
/** Same limit as `server/messageReplyPreview.ts`. */
export const REPLY_PREVIEW_LENGTH = 140;
/** How long the original stays ringed after a tap on its quote. */
export const HIGHLIGHT_MS = 1200;

/** Whether a drag is the reply swipe (clearly sideways, to the right) and not a scroll. */
export function claimsSwipe(dx: number, dy: number): boolean {
  return dx > 8 && dx > Math.abs(dy) * 1.5;
}

export function shouldStartReply(dx: number): boolean {
  return dx >= SWIPE_REPLY_DISTANCE;
}

export function swipeOffset(dx: number): number {
  return Math.max(0, Math.min(SWIPE_REPLY_MAX, dx));
}

/** Bots do not read quotes, a paused conversation takes no messages, and a message still being sent has no id yet. */
export function canReplyTo(
  message: Pick<Message, 'id'>,
  chat: {botChat: boolean; paused: boolean},
): boolean {
  return !chat.botChat && !chat.paused && !message.id.startsWith('temp-');
}

type Quote = Pick<MessageReplyPreview, 'senderId' | 'preview' | 'kind'>;

export function quoteName(
  quote: Pick<Quote, 'senderId'>,
  myId: string | undefined,
  otherName: string,
): string {
  return quote.senderId === myId ? 'You' : otherName;
}

export function quoteText(quote: Pick<Quote, 'preview' | 'kind'>): string {
  return quote.kind === 'voice' ? 'Voice message' : quote.preview;
}

export function quoteAccessibilityLabel(
  quote: Quote,
  myId: string | undefined,
  otherName: string,
): string {
  const whose =
    quote.senderId === myId ? 'your message' : `the message from ${otherName}`;
  return `Go to ${whose}: ${quoteText(quote)}`;
}

export function replyBarLabel(
  message: Pick<Message, 'senderId'>,
  myId: string | undefined,
  otherName: string,
): string {
  return message.senderId === myId
    ? 'Replying to yourself'
    : `Replying to ${otherName}`;
}

/**
 * The quote for a message that is being sent, shown until the server's copy
 * (with the real quote) replaces it. Mirrors `replyPreview` on the server.
 */
export function localReplyPreview(
  original: Pick<Message, 'id' | 'senderId' | 'content' | 'messageType'>,
): MessageReplyPreview {
  if (original.messageType === 'audio') {
    return {id: original.id, senderId: original.senderId, preview: '', kind: 'voice'};
  }
  const line = original.content.replace(/\s+/g, ' ').trim();
  const preview =
    line.length > REPLY_PREVIEW_LENGTH
      ? `${line.slice(0, REPLY_PREVIEW_LENGTH - 1)}…`
      : line;
  return {id: original.id, senderId: original.senderId, preview, kind: 'text'};
}
