import React from 'react';
import {StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {Icon, Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {useSignupFull} from '@/hooks/useSignupFull';
import {TABLES_FULL_NOTICE} from '@utils/signupHold';

/**
 * One-line, non-blocking notice on the sign-up screens while every place is
 * taken. Finishing the form is still worthwhile: the Location screen then
 * seats the person when a place opens. Renders nothing when there is room.
 */
export function TablesFullNotice({style}: {style?: StyleProp<ViewStyle>}) {
  const theme = useAppTheme();
  const full = useSignupFull();
  if (!full) {
    return null;
  }
  return (
    <View
      testID="notice-tables-full"
      accessibilityRole="alert"
      style={[styles.box, {backgroundColor: theme.colors.primaryContainer}, style]}>
      <Icon source="clock-outline" size={18} color={theme.colors.onPrimaryContainer} />
      <Text variant="bodySmall" style={[styles.text, {color: theme.colors.onPrimaryContainer}]}>
        {TABLES_FULL_NOTICE}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 12, padding: 12},
  text: {flexShrink: 1, fontSize: 13, lineHeight: 18},
});
