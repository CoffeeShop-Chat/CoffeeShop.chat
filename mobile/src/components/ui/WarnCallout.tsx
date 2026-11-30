import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Text, Icon} from 'react-native-paper';
import {useAppTheme} from '../../theme/cafeQuotidien';

/**
 * Boxed warn-toned callout — the heavier "come back later" treatment
 * (rate-limits, permission-denied hints). NOT for field-validation errors,
 * which stay inline in the error color (design judgment call #1).
 */
export function WarnCallout({
  children,
  icon = 'refresh',
  testID,
}: {
  children: React.ReactNode;
  icon?: string;
  testID?: string;
}) {
  const theme = useAppTheme();
  return (
    <View
      testID={testID}
      style={[
        styles.box,
        {borderColor: theme.colors.warn, backgroundColor: `${theme.colors.warn}1A`},
      ]}>
      <Icon source={icon} size={18} color={theme.colors.warnText} />
      <Text variant="bodySmall" style={[styles.text, {color: theme.colors.warnText}]}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 48,
  },
  text: {flexShrink: 1},
});
