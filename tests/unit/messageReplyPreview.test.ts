import { describe, expect, it } from 'vitest';
import { REPLY_PREVIEW_LENGTH, replyPreview, replyTargetId } from '../../server/messageReplyPreview';

const base = { id: 'm1', senderId: 'u1', content: 'hello', messageType: 'text' as string | null };

describe('replyPreview', () => {
  it('gives the id, the author, one line of text and the kind', () => {
    expect(replyPreview(base)).toEqual({ id: 'm1', senderId: 'u1', preview: 'hello', kind: 'text' });
  });

  it('collapses line breaks and runs of spaces', () => {
    expect(replyPreview({ ...base, content: ' a\n\n b \t c ' }).preview).toBe('a b c');
  });

  it('cuts at the limit with an ellipsis', () => {
    const preview = replyPreview({ ...base, content: 'x'.repeat(500) }).preview;
    expect(preview).toHaveLength(REPLY_PREVIEW_LENGTH);
    expect(preview.endsWith('…')).toBe(true);
    expect(replyPreview({ ...base, content: 'x'.repeat(REPLY_PREVIEW_LENGTH) }).preview.endsWith('x')).toBe(true);
  });

  it('never carries the words or the sound of a voice message', () => {
    expect(replyPreview({ ...base, messageType: 'audio', content: '[Voice Message]' }))
      .toEqual({ id: 'm1', senderId: 'u1', preview: '', kind: 'voice' });
  });
});

describe('replyTargetId', () => {
  it('accepts only something shaped like a message id', () => {
    expect(replyTargetId('3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f')).toBe('3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f');
    for (const bad of [undefined, null, '', 'abc', 42, {}, ['3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f'], "3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f' or 1=1"]) {
      expect(replyTargetId(bad)).toBeNull();
    }
  });
});
