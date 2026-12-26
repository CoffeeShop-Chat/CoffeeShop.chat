// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  canReplyTo, localReplyPreview, quoteLabel, quoteName, quoteText, replyBarLabel, replyOf,
} from '../../client/src/lib/messageReply';
import { REPLY_PREVIEW_LENGTH, replyPreview } from '../../server/messageReplyPreview';
import { MessageQuote } from '../../client/src/components/chat/MessageQuote';
import { ReplyBar } from '../../client/src/components/chat/ReplyBar';

// Replying to one particular message on the website. The page sends only the
// id of the message being answered; the quote it shows comes from the server.
const message = (over: Record<string, unknown> = {}) => ({
  id: 'm1', senderId: 'them', receiverId: 'me', content: 'Doors at 7.', messageType: 'text', ...over,
}) as any;

describe('web reply rules', () => {
  const person = { botChat: false, paused: false };

  it('allows a delivered text message in a chat with a person', () => {
    expect(canReplyTo(message(), person)).toBe(true);
  });

  it('refuses in a bot chat, a paused chat, for a message still being sent, and for a call marker', () => {
    expect(canReplyTo(message(), { ...person, botChat: true })).toBe(false);
    expect(canReplyTo(message(), { ...person, paused: true })).toBe(false);
    expect(canReplyTo(message({ id: 'temp-1' }), person)).toBe(false);
    expect(canReplyTo(message({ messageType: 'voice-note' }), person)).toBe(false);
  });

  it('names the author and the line', () => {
    expect(quoteName({ senderId: 'me' }, 'me', 'WildLion10')).toBe('You');
    expect(quoteName({ senderId: 'them' }, 'me', 'WildLion10')).toBe('WildLion10');
    expect(quoteText({ preview: 'Doors at 7.', kind: 'text' })).toBe('Doors at 7.');
    expect(quoteText({ preview: '', kind: 'voice' })).toBe('Voice message');
    expect(quoteLabel({ senderId: 'them', preview: 'Doors at 7.', kind: 'text' }, 'me', 'WildLion10'))
      .toBe('Go to the message from WildLion10: Doors at 7.');
    expect(replyBarLabel(message(), 'me', 'WildLion10')).toBe('Replying to WildLion10');
    expect(replyBarLabel(message({ senderId: 'me' }), 'me', 'WildLion10')).toBe('Replying to yourself');
  });

  it('reads the quote a message carries, or none', () => {
    const quote = { id: 'm1', senderId: 'them', preview: 'Doors at 7.', kind: 'text' };
    expect(replyOf({ ...message(), replyTo: quote })).toEqual(quote);
    expect(replyOf(message())).toBeNull();
    expect(replyOf({ ...message(), replyTo: null })).toBeNull();
  });

  // Shown only until the server's copy arrives; it must read the same.
  it('previews a message being sent exactly as the server will', () => {
    for (const content of ['hello', ' a\n\n b  c ', 'x'.repeat(REPLY_PREVIEW_LENGTH), 'x'.repeat(400)]) {
      expect(localReplyPreview(message({ content }))).toEqual(replyPreview(message({ content })));
    }
    expect(localReplyPreview(message({ messageType: 'audio' }))).toEqual(replyPreview(message({ messageType: 'audio' })));
  });
});

describe('web reply pieces', () => {
  let root: Root;
  let container: HTMLElement;
  const mount = async (element: React.ReactElement) => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    root = createRoot(container);
    await act(async () => { root.render(element); });
  };
  afterEach(async () => { await act(async () => root?.unmount()); });

  it('the quote is a button that names the author and the line', async () => {
    const onClick = vi.fn();
    await mount(React.createElement(MessageQuote, {
      name: 'WildLion10', text: 'Doors at 7.', voice: false, sent: false,
      label: 'Go to the message from WildLion10: Doors at 7.', onClick,
    }));
    const button = container.querySelector('button[data-testid="message-quote"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Go to the message from WildLion10: Doors at 7.');
    expect(button.textContent).toContain('WildLion10');
    expect(button.textContent).toContain('Doors at 7.');
    await act(async () => { button.click(); });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('the bar says whom is being answered and can be cancelled', async () => {
    const onCancel = vi.fn();
    await mount(React.createElement(ReplyBar, { label: 'Replying to WildLion10', text: 'Doors at 7.', onCancel }));
    expect(container.textContent).toContain('Replying to WildLion10');
    expect(container.textContent).toContain('Doors at 7.');
    const cancel = container.querySelector('button[aria-label="Cancel reply"]') as HTMLButtonElement;
    await act(async () => { cancel.click(); });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
