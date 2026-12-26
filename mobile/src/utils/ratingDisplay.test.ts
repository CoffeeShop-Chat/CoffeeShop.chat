import {ratingSummary, starsFromStored} from './ratingDisplay';

describe('ratingSummary', () => {
  it('says there are no ratings yet instead of a made-up 5.0', () => {
    expect(ratingSummary(null, 0)).toEqual({rated: false, value: null, text: 'No ratings yet'});
    expect(ratingSummary(5, 0).text).toBe('No ratings yet');
  });
  it('shows the average to one decimal once someone has rated', () => {
    expect(ratingSummary(4.25, 3)).toEqual({rated: true, value: '4.3', text: '4.3'});
  });
});

// A profile payload carries the stored number: the average times 100.
describe('starsFromStored', () => {
  it('turns the stored number into stars', () => {
    expect(starsFromStored(500)).toBe(5);
    expect(starsFromStored(450)).toBe(4.5);
    expect(starsFromStored(100)).toBe(1);
  });
  it('is 0 for nothing, and never above 5', () => {
    expect(starsFromStored(0)).toBe(0);
    expect(starsFromStored(null)).toBe(0);
    expect(starsFromStored(undefined)).toBe(0);
    expect(starsFromStored(Number.NaN)).toBe(0);
    expect(starsFromStored(900)).toBe(5);
  });
});

describe('screens that show a profile payload rating', () => {
  const fs = require('fs');
  const path = require('path');
  const src = path.resolve(path.dirname(expect.getState().testPath as string), '..');
  const read = (file: string): string => fs.readFileSync(path.join(src, file), 'utf8');
  it('convert it first, never print the stored number', () => {
    for (const file of ['screens/main/FriendsScreen.tsx', 'utils/chatPerson.ts']) {
      const text = read(file);
      expect(text).toContain('starsFromStored(');
      expect(text).not.toMatch(/averageRating\.toFixed\(/);
    }
  });
});
