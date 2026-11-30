// react-native-vector-icons ships no bundled TypeScript types and no
// @types/react-native-vector-icons is installed, so every file importing a
// per-family submodule (e.g. `react-native-vector-icons/MaterialCommunityIcons`)
// hits TS7016 ("implicitly has an 'any' type"). This ambient declaration is the
// fix TS itself suggests. Task 8 (emoji → MaterialCommunityIcons swap) added six
// new call sites of this import, which would have 6x'd the pre-existing TS7016
// noise (2 baseline instances, in AppNavigator.tsx / AudioPlayer.tsx) without it.
declare module 'react-native-vector-icons/MaterialCommunityIcons';
