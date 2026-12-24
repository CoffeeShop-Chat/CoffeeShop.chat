import type { Message, MessageReplyPreview } from '@shared/schema';
import { VOICE_NOTE_MESSAGE_TYPE } from '@shared/voiceNote';

/**
 * Replying to one particular message: the rules and the words for the website.
 * Pure. The quote a reply shows is built by the server from the stored
 * original; the page sends only the id of the message being answered.
 */

/** Same limit as `server/messageReplyPreview.ts`. */
const REPLY_PREVIEW_LENGTH = 140;
/** How long the original stays ringed after a click on its quote. */
export const HIGHLIGHT_MS = 1200;

type Quote = Pick<MessageReplyPreview, 'senderId' | 'preview' | 'kind'>;

/** Bots do not read quotes, a paused conversation takes no messages, a message still being sent has no id yet, and a call marker is not a message. */
export function canReplyTo(
  message: Pick<Message, 'id' | 'messageType'>,
  chat: { botChat: boolean; paused: boolean },
): boolean {
  return !chat.botChat && !chat.paused && !message.id.startsWith('temp-')
    && message.messageType !== VOICE_NOTE_MESSAGE_TYPE;
}

/** The quote a message carries, if any. Older servers send none. */
export function replyOf(message: object): MessageReplyPreview | null {
  return (message as { replyTo?: MessageReplyPreview | null }).replyTo ?? null;
}

export function quoteName(quote: Pick<Quote, 'senderId'>, myId: string | undefined, otherName: string): string {
  return quote.senderId === myId ? 'You' : otherName;
}

export function quoteText(quote: Pick<Quote, 'preview' | 'kind'>): string {
  return quote.kind === 'voice' ? 'Voice message' : quote.preview;
}

export function quoteLabel(quote: Quote, myId: string | undefined, otherName: string): string {
  const whose = quote.senderId === myId ? 'your message' : `the message from ${otherName}`;
  return `Go to ${whose}: ${quoteText(quote)}`;
}

export function replyBarLabel(message: Pick<Message, 'senderId'>, myId: string | undefined, otherName: string): string {
  return message.senderId === myId ? 'Replying to yourself' : `Replying to ${otherName}`;
}

/** The quote for a message that is being sent, until the server's copy replaces it. Mirrors the server. */
export function localReplyPreview(
  original: Pick<Message, 'id' | 'senderId' | 'content' | 'messageType'>,
): MessageReplyPreview {
  if (original.messageType === 'audio') {
    return { id: original.id, senderId: original.senderId, preview: '', kind: 'voice' };
  }
  const line = original.content.replace(/\s+/g, ' ').trim();
  const preview = line.length > REPLY_PREVIEW_LENGTH ? `${line.slice(0, REPLY_PREVIEW_LENGTH - 1)}…` : line;
  return { id: original.id, senderId: original.senderId, preview, kind: 'text' };
}
