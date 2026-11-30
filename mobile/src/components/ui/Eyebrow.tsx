import React from 'react';
import {StyleSheet, type StyleProp, type TextStyle} from 'react-native';
import {Text} from 'react-native-paper';
import {useAppTheme} from '../../theme/cafeQuotidien';

/** Mono uppercase micro-label ("INVITE ONLY", "STEP 02 / 04") — the Café eyebrow idiom. */
export function Eyebrow({children, style}: {children: string; style?: StyleProp<TextStyle>}) {
  const theme = useAppTheme();
  return (
    <Text
      variant="labelSmall"
      testID="eyebrow-text"
      style={[styles.eyebrow, {color: theme.colors.cremaText}, style]}>
      {children.toUpperCase()}
    </Text>
  );
}

const styles = StyleSheet.create({
  eyebrow: {letterSpacing: 1.4},
});
