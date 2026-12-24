import {chatInChatsTab} from './chatRoute';

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(path.dirname(expect.getState().testPath as string), '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry: any) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

// A chat lives in the Chats tab's own stack. Opened from another tab before the
// Chats tab had ever been shown, it used to become that stack's FIRST screen:
// the conversation list was never underneath it, so Back left for the other
// tab and the Chats tab showed that one chat with no way to reach the list
// (found on a Pixel, 2026-12-25). `initial: false` keeps the list underneath.
describe('chatInChatsTab', () => {
  it('opens the chat above the conversation list', () => {
    expect(chatInChatsTab('u2', 'WildLion10')).toEqual({
      screen: 'Chat',
      params: {userId: 'u2', username: 'WildLion10'},
      initial: false,
    });
  });

  it('is the only way a chat is opened from outside the Chats stack', () => {
    const offenders = sourceFiles(SRC)
      .filter(file => !file.endsWith(path.join('navigation', 'chatRoute.ts')))
      .filter(file => /screen:\s*['"]Chat['"]/.test(fs.readFileSync(file, 'utf8')))
      .map(file => path.relative(SRC, file));
    expect(offenders).toEqual([]);
  });

  it('is used by every screen known to open a chat from another tab', () => {
    for (const file of [
      'screens/main/ActiveUsersScreen.tsx',
      'screens/main/FriendsScreen.tsx',
      'contexts/NotificationContext.tsx',
    ]) {
      expect(fs.readFileSync(path.join(SRC, file), 'utf8')).toContain('chatInChatsTab(');
    }
  });
});
