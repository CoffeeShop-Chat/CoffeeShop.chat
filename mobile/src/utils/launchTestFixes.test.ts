// A module, so these names do not collide with other test files' top-level ones.
export {};

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(path.dirname(expect.getState().testPath as string), '..');
const read = (file: string): string => fs.readFileSync(path.join(SRC, file), 'utf8');

// Findings of the three-way launch test (2026-12-25) that live in the app.

describe('a push that arrives while the app is open', () => {
  const context = read('contexts/NotificationContext.tsx');

  it('raises no system dialog (each like used to pop a blocking one, and they stacked)', () => {
    expect(context).not.toMatch(/Alert\.alert\(/);
    expect(context).not.toMatch(/import \{[^}]*\bAlert\b[^}]*\} from 'react-native'/);
    expect(context).toContain('messaging().onMessage(');
  });

  it('a tapped duel or friend-request notification opens the right tab', () => {
    expect(context).toMatch(/case 'duel_challenge':\s*case 'duel_turn':[\s\S]*?navigate\('MainTabs', \{screen: 'Duels'\}\)/);
    expect(context).toMatch(/case 'friend_request':[\s\S]*?navigate\('MainTabs', \{screen: 'Discover'\}\)/);
  });
});

describe('the Discover card', () => {
  const card = read('components/UserCard.tsx');

  it('takes its distance and age/gender wording from the shared helpers', () => {
    expect(card).toContain("import {distanceLabel, saidFacts} from '@utils/personFacts';");
    expect(card).toContain('const distanceText = distanceLabel(user);');
    expect(card).not.toContain('No demographics');
    expect(card).not.toMatch(/if \(!distance\) return 'Location not set'/);
  });
});
