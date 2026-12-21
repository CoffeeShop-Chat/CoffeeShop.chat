module.exports = {
  preset: 'react-native',
  // react-native-audio-recorder-player v4 (and its react-native-nitro-modules
  // peer) ship untranspiled ESM, which the react-native preset's default
  // transformIgnorePatterns skips — Jest then chokes on `import`. Let Babel
  // transform them so the audio hooks can be unit-tested. This EXTENDS the RN
  // preset's own groups ((jest-)?react-native | @react-native(-community)?) —
  // do not drop them, or the first suite touching e.g. @react-native-community/*
  // dies with "Cannot use import statement outside a module".
  // react-native-vector-icons (Task 8, emoji → MaterialCommunityIcons swap)
  // ships the same untranspiled-ESM shape — any test that transitively renders
  // a component importing it (e.g. LocationSelector.tsx) hits the identical
  // "Cannot use import statement outside a module" failure without this entry.
  // The safe-area package's official Jest mock also ships as ESM.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|react-native-audio-recorder-player|react-native-nitro-modules|react-native-vector-icons|react-native-markdown-display|react-native-fit-image|react-native-safe-area-context|@react-navigation)/)',
  ],
  moduleNameMapper: {
    // react-native-paper `require()`s PNGs (e.g. Appbar's back chevron). Paper
    // is outside the transformIgnorePatterns allowlist above, so the RN preset's
    // asset transformer never sees those files and Jest tries to parse the raw
    // binary as JavaScript ("SyntaxError: Invalid or unexpected token"). Map
    // image requires to a stub asset id instead — any screen with an
    // `Appbar.BackAction` is otherwise unrenderable under Jest.
    '\\.(png|jpg|jpeg|gif|webp)$': '<rootDir>/__mocks__/imageAsset.js',
  },
};
