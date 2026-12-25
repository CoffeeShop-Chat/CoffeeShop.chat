// The avatar preview must come from our own server: asking DiceBear directly
// showed it the phone's address (found 2026-12-26).
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => 'https://chat.test',
}));

import {generateAvatarFromUser} from '@shared/avatarUtils';
import {resolveAvatarUrl} from '@/utils/avatarUrl';

it('builds the preview through the active server', () => {
  const url = generateAvatarFromUser({username: 'KindFox92'});
  expect(resolveAvatarUrl(url)).toBe(
    'https://chat.test/api/avatars/preview/bottts/KindFox92?format=png',
  );
});
