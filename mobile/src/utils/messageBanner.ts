// The banner shown inside the open app when a message arrives for a chat the
// person is not looking at (design: docs/design/2026-12-25-mobile-message-banner-
// claude-design-prompt.md). Pure rules only, no native imports: usable under Jest.
import {isBot} from './botUtils';

/** It leaves by itself after about four seconds. */
export const BANNER_VISIBLE_MS = 4000;

/** The screen the person is on: the navigator's current route. */
export interface BannerRoute {
  name: string;
  params?: {userId?: string} | Record<string, unknown>;
}

/** What arrives over the live connection: a message with its sender attached. */
export interface IncomingMessage {
  id?: string;
  senderId?: string;
  content?: string | null;
  messageType?: string | null;
  sender?: {id?: string; username?: string; avatarUrl?: string | null} | null;
}

export type BannerState =
  | null
  | {
      kind: 'one';
      senderId: string;
      username: string;
      avatarUrl: string | null;
      preview: string;
      isVoice: boolean;
      isBot: boolean;
      /** Messages from this person since the banner came up. */
      count: number;
    }
  /** Several people wrote while it was up: one banner, which opens Chats. */
  | {kind: 'many'; senderIds: string[]};

/**
 * Is this message worth a banner? Not my own, not without a sender to show,
 * and never for the conversation that is open (it appears there by itself).
 */
export function shouldShowBanner(input: {
  message: IncomingMessage;
  myId: string | null | undefined;
  route: BannerRoute | undefined;
}): boolean {
  const {message, myId, route} = input;
  if (!myId) return false;
  const senderId = message.senderId;
  if (!senderId || senderId === myId) return false;
  if (!message.sender?.username) return false;
  const openChat = route?.name === 'Chat' ? (route.params as {userId?: string} | undefined)?.userId : null;
  return openChat !== senderId;
}

/** The banner after one more message, given what it shows now. */
export function nextBanner(current: BannerState, message: IncomingMessage): BannerState {
  const senderId = message.senderId as string;
  if (current?.kind === 'many') {
    return current.senderIds.includes(senderId)
      ? current
      : {kind: 'many', senderIds: [...current.senderIds, senderId]};
  }
  if (current?.kind === 'one' && current.senderId !== senderId) {
    return {kind: 'many', senderIds: [current.senderId, senderId]};
  }
  const username = message.sender?.username ?? '';
  const isVoice = message.messageType === 'audio';
  return {
    kind: 'one',
    senderId,
    username,
    avatarUrl: message.sender?.avatarUrl ?? null,
    preview: isVoice ? 'Voice message' : (message.content ?? '').replace(/\s+/g, ' ').trim(),
    isVoice,
    isBot: isBot(username),
    count: current?.kind === 'one' ? current.count + 1 : 1,
  };
}

/** What a screen reader says for the banner. */
export function bannerLabel(state: BannerState): string {
  if (!state) return '';
  if (state.kind === 'many') {
    return `New messages from ${state.senderIds.length} people. Opens Chats.`;
  }
  if (state.count > 1) return `${state.count} new messages from ${state.username}`;
  return state.isVoice
    ? `Voice message from ${state.username}`
    : `New message from ${state.username}`;
}

// The first screen of each tab has no header with a Back button.
const TAB_ROOTS = new Set(['Discover', 'ConversationsList', 'FeedList', 'DuelsHub', 'ProfileView']);

/**
 * Where and in what form the banner shows on this screen. `offset` is the
 * distance below the status bar: 8 on a tab, 64 on a pushed screen so that it
 * sits under the 56 px header and Back stays free. During a duel only a quiet,
 * untappable marker is shown: a tap would abandon the question and reading a
 * preview costs the speed bonus.
 */
export function bannerPlacement(route: BannerRoute | undefined): {
  form: 'full' | 'compact';
  offset: number;
} {
  if (route?.name === 'Duel') return {form: 'compact', offset: 8};
  return {form: 'full', offset: route && TAB_ROOTS.has(route.name) ? 8 : 64};
}
