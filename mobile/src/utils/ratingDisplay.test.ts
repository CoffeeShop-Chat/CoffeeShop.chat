import {ratingSummary} from './ratingDisplay';

describe('ratingSummary', () => {
  it('says there are no ratings yet instead of a made-up 5.0', () => {
    expect(ratingSummary(null, 0)).toEqual({rated: false, value: null, text: 'No ratings yet'});
    expect(ratingSummary(5, 0).text).toBe('No ratings yet');
  });
  it('shows the average to one decimal once someone has rated', () => {
    expect(ratingSummary(4.25, 3)).toEqual({rated: true, value: '4.3', text: '4.3'});
  });
});
