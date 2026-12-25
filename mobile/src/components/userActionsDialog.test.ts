import {
  actionsFor,
  opensChatDirectly,
  personSummary,
  shouldDismissSheet,
  shownInterests,
} from './userActionsDialog';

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

// The sheet's header says who this is, in the same words as the Discover card.
describe('personSummary', () => {
  it('joins what is known about the person', () => {
    expect(personSummary({ageRange: '26-35', gender: 'Male', distance: 4.2})).toBe(
      '26-35 · Male · 4.2km away',
    );
  });

  it('says so when the location is not set, as the card does', () => {
    expect(personSummary({ageRange: '26-35', gender: 'Male'})).toBe(
      '26-35 · Male · Location not set',
    );
  });

  it('leaves out what is missing', () => {
    expect(personSummary({gender: 'Female', distance: 0.4})).toBe('Female · Less than 1km away');
    expect(personSummary({ageRange: 'Prefer not to say', gender: 'Prefer not to say'})).toBe('Location not set');
    expect(personSummary({gender: 'Male', distance: 0})).toBe('Male · Less than 1km away');
    expect(personSummary({})).toBe('Location not set');
    expect(personSummary({distance: 37.6})).toBe('38km away');
  });
});

describe('shownInterests', () => {
  it('shows up to four, without repeats, and counts the rest', () => {
    expect(shownInterests(['Art', 'Music', 'Art', 'Movies', 'Gaming', 'Sports', 'Tech'])).toEqual({
      shown: ['Art', 'Music', 'Movies', 'Gaming'],
      more: 2,
    });
  });

  it('shows all of a short list', () => {
    expect(shownInterests(['Art', 'Music'])).toEqual({shown: ['Art', 'Music'], more: 0});
    expect(shownInterests(undefined)).toEqual({shown: [], more: 0});
  });
});

// Swiping the sheet down closes it: far enough, or fast enough.
describe('shouldDismissSheet', () => {
  it('closes after a long enough drag down', () => {
    expect(shouldDismissSheet(120, 0)).toBe(true);
    expect(shouldDismissSheet(200, 0.1)).toBe(true);
  });

  it('closes on a quick flick down, even a short one', () => {
    expect(shouldDismissSheet(30, 1.2)).toBe(true);
  });

  it('stays open after a small or slow nudge', () => {
    expect(shouldDismissSheet(40, 0.2)).toBe(false);
    expect(shouldDismissSheet(0, 0)).toBe(false);
  });

  it('never closes on an upward movement', () => {
    expect(shouldDismissSheet(-150, -2)).toBe(false);
    expect(shouldDismissSheet(-10, 1.5)).toBe(false);
  });
});

