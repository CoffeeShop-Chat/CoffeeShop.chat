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
  it('words the range the server sent, whatever the number beside it says', () => {
    expect(distanceLabel({distanceBand: 'under10', distance: 10})).toBe('under 10 km');
    expect(distanceLabel({distanceBand: 'under50', distance: 50})).toBe('10–50 km');
    expect(distanceLabel({distanceBand: 'under100', distance: 100})).toBe('50–100 km');
    expect(distanceLabel({distanceBand: 'over100', distance: null})).toBe('over 100 km');
  });

  it('says nothing when there is nothing to measure', () => {
    expect(distanceLabel({distanceBand: null, distance: null})).toBeNull();
    expect(distanceLabel({distance: null})).toBeNull();
    expect(distanceLabel({})).toBeNull();
  });

  it('turns the exact number of an older server into a range (0 is a real distance)', () => {
    const labels = [0, 4.2, 37.6, 80, 250].map(distance => distanceLabel({distance}));
    expect(labels).toEqual(['under 10 km', 'under 10 km', '10–50 km', '50–100 km', 'over 100 km']);
  });
});
