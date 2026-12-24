import {
  actionsDialogStyle,
  actionsFor,
  opensChatDirectly,
} from './userActionsDialog';

// The dialog used to size itself to its content (`alignSelf: 'center'` with a
// `maxWidth`). On a phone that came out narrow and far too tall, with Cancel
// floating in the empty space (reported 2026-12-25). It now has a definite
// width: the library's own on a phone, a fixed 400 on anything wider.
describe('actionsDialogStyle', () => {
  it('leaves a phone to the library default, which fills the width', () => {
    expect(actionsDialogStyle(360)).toBeUndefined();
    expect(actionsDialogStyle(430)).toBeUndefined();
    expect(actionsDialogStyle(452)).toBeUndefined();
  });

  it('gives a wide screen a fixed, centred 400', () => {
    expect(actionsDialogStyle(453)).toEqual({width: 400, alignSelf: 'center'});
    expect(actionsDialogStyle(1024)).toEqual({width: 400, alignSelf: 'center'});
  });

  it('never sizes the dialog to its content', () => {
    for (const width of [320, 360, 600, 1024]) {
      const style = actionsDialogStyle(width);
      // Centring without a definite width is what made it shrink and stretch.
      expect(style === undefined || typeof style.width === 'number').toBe(true);
      expect(style && 'maxWidth' in style).toBeFalsy();
    }
  });
});

// TriviaBot and SupportBot are not people: there is nobody to duel, rate,
// report or ignore, so their dialog offers the one thing that works.
describe('actionsFor', () => {
  it('offers a person every action, in the order the dialog shows them', () => {
    expect(actionsFor('WildLion10')).toEqual(['message', 'challenge', 'rate', 'report', 'ignore']);
  });

  it('offers a bot only a message', () => {
    expect(actionsFor('TriviaBot')).toEqual(['message']);
    expect(actionsFor('SupportBot')).toEqual(['message']);
  });

  it('treats a look-alike name as a person', () => {
    expect(actionsFor('triviabot')).toHaveLength(5);
    expect(actionsFor('TriviaBot2')).toHaveLength(5);
  });
});

// A dialog with one choice is a wasted tap: when a message is all there is,
// tapping the card opens the chat straight away.
describe('opensChatDirectly', () => {
  it('is true for the two bots and false for a person', () => {
    expect(opensChatDirectly('TriviaBot')).toBe(true);
    expect(opensChatDirectly('SupportBot')).toBe(true);
    expect(opensChatDirectly('WildLion10')).toBe(false);
  });

  it('is used by the Discover screen before it shows the dialog', () => {
    const fs = require('fs');
    const path = require('path');
    const screen = fs.readFileSync(
      path.resolve(
        path.dirname(expect.getState().testPath as string),
        '../screens/main/ActiveUsersScreen.tsx',
      ),
      'utf8',
    );
    const press = screen.slice(
      screen.indexOf('const handleUserPress'),
      screen.indexOf('const handleMessage'),
    );
    expect(press).toContain('opensChatDirectly(user.username)');
    expect(press.indexOf('opensChatDirectly')).toBeLessThan(
      press.indexOf('setActionsMenuVisible(true)'),
    );
  });
});

