import {cafeLightTheme, cafeDarkTheme} from './cafeQuotidien';

const CUSTOM_ROLES = ['cremaText', 'warn', 'warnText', 'success'] as const;

describe('cafeQuotidien themes', () => {
  it('exposes every custom role in both themes', () => {
    for (const role of CUSTOM_ROLES) {
      expect((cafeLightTheme.colors as any)[role]).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect((cafeDarkTheme.colors as any)[role]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
  it('matches the token sheet exactly (spot checks)', () => {
    expect(cafeLightTheme.colors.primary).toBe('#C8623B');
    expect(cafeLightTheme.colors.background).toBe('#F2EBDD');
    expect((cafeLightTheme.colors as any).cremaText).toBe('#9A4526');
    expect(cafeDarkTheme.colors.primary).toBe('#E37A4D');
    expect(cafeDarkTheme.colors.background).toBe('#1A140F');
    expect((cafeDarkTheme.colors as any).cremaText).toBe('#E37A4D');
  });
  it('light and dark genuinely differ', () => {
    expect(cafeLightTheme.colors.background).not.toBe(cafeDarkTheme.colors.background);
    expect(cafeLightTheme.colors.onBackground).not.toBe(cafeDarkTheme.colors.onBackground);
  });
  it('sets the Café shape and type', () => {
    expect(cafeLightTheme.roundness).toBe(3);
    expect((cafeLightTheme.fonts as any).headlineMedium.fontFamily).toBe(
      'BricolageGrotesque_600SemiBold',
    );
    expect((cafeLightTheme.fonts as any).labelSmall.fontFamily).toBe('JetBrainsMono_400Regular');
    expect((cafeLightTheme.fonts as any).titleSmall.fontFamily).toBe('Geist_500Medium');
    expect((cafeLightTheme.fonts as any).bodyLarge.fontFamily).toBe('Geist_400Regular');
    expect((cafeLightTheme.fonts as any).bodySmall.fontFamily).toBe('Geist_400Regular');
  });
  it('overrides the error-container pair in both themes (contrast-adjusted from the token sheet)', () => {
    expect(cafeLightTheme.colors.errorContainer).toBe('#FBE6E1');
    expect(cafeLightTheme.colors.onErrorContainer).toBe('#8C2B1E');
    expect(cafeDarkTheme.colors.errorContainer).toBe('#331611');
    expect(cafeDarkTheme.colors.onErrorContainer).toBe('#F0A496');
  });
  it('overrides secondaryContainer so stock MD3 purple never leaks through', () => {
    expect(cafeLightTheme.colors.secondaryContainer).toBe('#F1D6C5');
    expect(cafeLightTheme.colors.onSecondaryContainer).toBe('#9A4526');
    expect(cafeDarkTheme.colors.secondaryContainer).toBe('#3B2418');
    expect(cafeDarkTheme.colors.onSecondaryContainer).toBe('#E8A07B');
  });
  it('overrides the MD3 elevation ramp so stock purple never leaks into headers/menus/dialogs', () => {
    expect((cafeLightTheme.colors as any).elevation).toEqual({
      level0: 'transparent',
      level1: '#EFE7D6',
      level2: '#E8DEC9',
      level3: '#E2D6BE',
      level4: '#DFD2B9',
      level5: '#DCCFB4',
    });
    expect((cafeDarkTheme.colors as any).elevation).toEqual({
      level0: 'transparent',
      level1: '#201812',
      level2: '#241B14',
      level3: '#2A2018',
      level4: '#2C221A',
      level5: '#2E2319',
    });
  });
});
