import {MD3LightTheme, MD3DarkTheme, configureFonts, useTheme} from 'react-native-paper';
import type {MD3Theme} from 'react-native-paper';

/**
 * Café Quotidien — the app-wide theme, generated from the design export
 * (docs/design/2026-07-11-mobile-auth-tokens.md — the BINDING token sheet).
 * Screens read colors ONLY via useAppTheme(); never hardcode hex elsewhere.
 */

const fonts = configureFonts({
  config: {
    displayLarge: {fontFamily: 'BricolageGrotesque_600SemiBold'},
    headlineMedium: {fontFamily: 'BricolageGrotesque_600SemiBold'},
    titleMedium: {fontFamily: 'Geist_500Medium'},
    titleSmall: {fontFamily: 'Geist_500Medium'},
    bodyLarge: {fontFamily: 'Geist_400Regular'},
    bodyMedium: {fontFamily: 'Geist_400Regular'},
    bodySmall: {fontFamily: 'Geist_400Regular'},
    labelSmall: {fontFamily: 'JetBrainsMono_400Regular', letterSpacing: 1.4},
  },
});

/**
 * The name's own font — Young Serif — for "CoffeeShop.Chat" and for the word
 * "Coffeeshop" in a headline. Never for other headlines, running text, buttons
 * or notifications. Spread it LAST in a style list: the family has one weight,
 * so a `fontWeight: 'bold'` left in force would make the system fake one.
 * (File and family are the font's PostScript name, the one string both iOS and
 * Android resolve; see mobile/assets/fonts/OFL-LICENSES.md.)
 */
export const wordmarkStyle = {
  fontFamily: 'YoungSerif-Regular',
  fontWeight: '400',
} as const;

const customLight = {
  cremaText: '#9A4526',
  warn: '#C68A2E',
  warnText: '#8A5A18',
  success: '#5D7A38',
};

const customDark = {
  cremaText: '#E37A4D',
  warn: '#E0A94B',
  warnText: '#E0A94B',
  success: '#86A95B',
};

export const cafeLightTheme = {
  ...MD3LightTheme,
  roundness: 3,
  fonts,
  colors: {
    ...MD3LightTheme.colors,
    primary: '#C8623B',
    onPrimary: '#FFF7EE',
    primaryContainer: '#F1D6C5',
    onPrimaryContainer: '#9A4526',
    secondary: '#221912',
    onSecondary: '#FFF7EE',
    secondaryContainer: '#F1D6C5',
    onSecondaryContainer: '#9A4526',
    background: '#F2EBDD',
    onBackground: '#221912',
    surface: '#E8DEC9',
    onSurface: '#221912',
    surfaceVariant: '#DCCFB4',
    onSurfaceVariant: '#5A4A3C',
    outline: '#D1C2A4',
    error: '#B43E2E',
    onError: '#FFF7EE',
    errorContainer: '#FBE6E1',
    onErrorContainer: '#8C2B1E',
    ...customLight,
    // Elevation ramp: MD3 tints elevated surfaces toward stock purple; these
    // café steps (paper → card → muted) are what headers (adaptNavigationTheme
    // card = level2), Menus, and Dialogs actually render.
    elevation: {
      level0: 'transparent',
      level1: '#EFE7D6',
      level2: '#E8DEC9', // = surface/card — nav headers get this
      level3: '#E2D6BE',
      level4: '#DFD2B9',
      level5: '#DCCFB4', // = surfaceVariant/muted
    },
  },
} as const;

export const cafeDarkTheme = {
  ...MD3DarkTheme,
  roundness: 3,
  fonts,
  colors: {
    ...MD3DarkTheme.colors,
    primary: '#E37A4D',
    onPrimary: '#1A140F',
    primaryContainer: '#3B2418',
    onPrimaryContainer: '#E8A07B',
    secondary: '#EFE4D0',
    onSecondary: '#1A140F',
    secondaryContainer: '#3B2418',
    onSecondaryContainer: '#E8A07B',
    background: '#1A140F',
    onBackground: '#EFE4D0',
    surface: '#241B14',
    onSurface: '#EFE4D0',
    surfaceVariant: '#2E2319',
    onSurfaceVariant: '#BFAE94',
    outline: '#3A2D20',
    error: '#D86250',
    onError: '#1A140F',
    errorContainer: '#331611',
    onErrorContainer: '#F0A496',
    ...customDark,
    elevation: {
      level0: 'transparent',
      level1: '#201812',
      level2: '#241B14', // = dark card — nav headers get this
      level3: '#2A2018',
      level4: '#2C221A',
      level5: '#2E2319', // = dark surfaceVariant
    },
  },
} as const;

/** Paper theme + the Café custom color roles, without per-call casts. */
export type AppTheme = MD3Theme & {colors: MD3Theme['colors'] & typeof customLight};

export const useAppTheme = () => useTheme<AppTheme>();
