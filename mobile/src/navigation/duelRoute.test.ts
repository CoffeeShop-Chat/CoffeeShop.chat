import {duelInDuelsTab} from './duelRoute';

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(path.dirname(expect.getState().testPath as string), '..');
const read = (file: string): string => fs.readFileSync(path.join(SRC, file), 'utf8');

// The same trap as chatInChatsTab: without `initial: false` a duel opened from
// another tab becomes the Duels stack's first screen, with no hub to go back to.
describe('duelInDuelsTab', () => {
  it('opens the duel above the hub', () => {
    expect(duelInDuelsTab('d1')).toEqual({screen: 'Duel', params: {duelId: 'd1'}, initial: false});
  });

  it('is how a challenge opens its duel from Discover and from a chat', () => {
    for (const file of ['screens/main/ActiveUsersScreen.tsx', 'screens/main/ChatScreen.tsx']) {
      expect(read(file)).toContain('duelInDuelsTab(');
      expect(read(file)).not.toMatch(/screen:\s*['"]Duel['"]/);
    }
  });
});
