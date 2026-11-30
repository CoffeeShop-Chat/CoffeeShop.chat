import {cafeLightTheme, cafeDarkTheme} from './cafeQuotidien';
import {duelTokens, stampTint, initialOf} from './duelTokens';

describe('duelTokens', () => {
  it('light values are pixel-faithful to the retired Duels palette', () => {
    const t = duelTokens(cafeLightTheme);
    expect(t).toEqual({
      ink3: '#8A7867', cremaDeep: '#A24A2A', cremaSoft: '#F3E1D6',
      successSoft: '#E4E8D7', warnSoft: '#F3E6CE', dangerSoft: '#F1DAD5',
      stampPine: '#3C5148',
    });
  });
  it('dark values match the vendored sheet', () => {
    const t = duelTokens(cafeDarkTheme);
    expect(t).toEqual({
      ink3: '#9E8C77', cremaDeep: '#C4623A', cremaSoft: '#3B2A20',
      successSoft: '#2E3423', warnSoft: '#38301F', dangerSoft: '#382019',
      stampPine: '#415850',
    });
  });
  it('stampTint is deterministic and swaps only pine by theme', () => {
    expect(stampTint('SameName', false, cafeLightTheme)).toBe(stampTint('SameName', false, cafeLightTheme));
    expect(stampTint('AnyBot', true, cafeLightTheme)).toBe(cafeLightTheme.colors.primary);
    expect(initialOf('  hello')).toBe('H');
  });
});
