import {distanceLabel, saidFacts} from './personFacts';

describe('saidFacts', () => {
  it('gives the age range and gender a person chose', () => {
    expect(saidFacts({ageRange: '26-35', gender: 'Male'})).toEqual(['26-35', 'Male']);
  });

  it('leaves out "Prefer not to say" instead of printing it', () => {
    expect(saidFacts({ageRange: 'Prefer not to say', gender: 'Prefer not to say'})).toEqual([]);
    expect(saidFacts({ageRange: '18-25', gender: 'prefer not to say'})).toEqual(['18-25']);
  });

  it('leaves out what is missing', () => {
    expect(saidFacts({ageRange: null, gender: undefined})).toEqual([]);
    expect(saidFacts({})).toEqual([]);
  });
});

describe('distanceLabel', () => {
  it('nothing to measure: the location is not set', () => {
    expect(distanceLabel(null)).toBe('Location not set');
    expect(distanceLabel(undefined)).toBe('Location not set');
  });

  it('0 km is a real distance (same square of the 1 km grid), not a missing location', () => {
    expect(distanceLabel(0)).toBe('Less than 1km away');
    expect(distanceLabel(0.4)).toBe('Less than 1km away');
  });

  it('further away', () => {
    expect(distanceLabel(4.2)).toBe('4.2km away');
    expect(distanceLabel(37.6)).toBe('38km away');
  });
});
