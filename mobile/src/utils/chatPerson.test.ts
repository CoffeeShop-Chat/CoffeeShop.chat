import {botLine, cardWhere, headerLabel, headerLine, introHint, isOnlineNow, ratingText} from './chatPerson';

const otter = {username: 'QuietOtter58', ageRange: '26-35', gender: 'Female', matchPercentage: 60, distance: 10, distanceBand: 'under10' as const};

describe('headerLine', () => {
  it('says age range, gender and match', () => {
    expect(headerLine(otter)).toBe('26-35 · Female · 60% match');
  });

  it('leaves out what the person did not say, never printing "Prefer not to say"', () => {
    expect(headerLine({username: 'A', ageRange: 'Prefer not to say', gender: 'Prefer not to say', matchPercentage: 25})).toBe('25% match');
    expect(headerLine({username: 'A', gender: 'Male'})).toBe('Male');
  });

  it('is empty when nothing is known yet (the header then shows the name alone)', () => {
    expect(headerLine({username: 'A'})).toBe('');
  });

  it('shows 0% as a fact, not as missing', () => {
    expect(headerLine({username: 'A', matchPercentage: 0})).toBe('0% match');
  });
});

describe('cardWhere', () => {
  it('adds the distance in the Discover card\'s words', () => {
    expect(cardWhere(otter)).toBe('26-35 · Female · under 10 km');
    expect(cardWhere({username: 'A', gender: 'Male', distanceBand: null})).toBe('Male');
    // A server older than the ranges sends the number only.
    expect(cardWhere({username: 'A', distance: 0})).toBe('under 10 km');
  });
});

describe('isOnlineNow', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  it('is the Discover card\'s five-minute window', () => {
    expect(isOnlineNow('2026-12-25T11:57:00Z', now)).toBe(true);
    expect(isOnlineNow('2026-12-25T11:54:00Z', now)).toBe(false);
  });
  it('is false for someone who hides their status (no time at all) or a bad value', () => {
    expect(isOnlineNow(null, now)).toBe(false);
    expect(isOnlineNow('not a date', now)).toBe(false);
  });
});

describe('ratingText', () => {
  it('reads the average and the count', () => {
    // The payload carries the stored number: the average times 100.
    expect(ratingText({username: 'A', averageRating: 480, ratingCount: 12})).toBe('4.8 from 12 ratings');
    expect(ratingText({username: 'A', averageRating: 500, ratingCount: 1})).toBe('5.0 from 1 rating');
    expect(ratingText({username: 'A', averageRating: 0, ratingCount: 0})).toBe('No ratings yet');
    expect(ratingText({username: 'A', averageRating: 450, ratingCount: 2})).toBe('4.5 from 2 ratings');
  });
});

describe('introHint', () => {
  it('names what the two people share, two at most', () => {
    expect(introHint({username: 'A', sharedInterests: ['Movies']})).toBe('You both like Movies. Say hello.');
    expect(introHint({username: 'A', sharedInterests: ['Movies', 'Sports', 'Art']})).toBe('You both like Movies and Sports. Say hello.');
  });
  it('is a plain invitation when they share nothing', () => {
    expect(introHint({username: 'A', sharedInterests: []})).toBe('Say hello.');
    expect(introHint({username: 'A'})).toBe('Say hello.');
  });
});

describe('bots and labels', () => {
  it('a bot says what it does', () => {
    expect(botLine('TriviaBot')).toBe('Trivia games · always here');
    expect(botLine('SupportBot')).toBe('Help and feedback · always here');
  });
  it('the header reads as one button', () => {
    expect(headerLabel(otter)).toBe('QuietOtter58, 26-35, Female, 60% match. Show profile');
    expect(headerLabel({username: 'A'})).toBe('A. Show profile');
  });
});
