import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Text, ProgressBar} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface MatchPercentageProps {
  percentage: number;
  size?: 'small' | 'medium' | 'large';
  showLabel?: boolean;
}

export function MatchPercentage({
  percentage,
  size = 'medium',
  showLabel = true,
}: MatchPercentageProps) {
  const theme = useAppTheme();

  // Determine color tier via theme roles (café-faithful, both light + dark).
  const getColor = () => {
    if (percentage >= 80) return theme.colors.success;
    if (percentage >= 60) return theme.colors.primary;
    if (percentage >= 40) return theme.colors.warn;
    if (percentage >= 20) return theme.colors.warnText;
    return theme.colors.error;
  };

  // Get size styles
  const getSizeStyles = () => {
    switch (size) {
      case 'small':
        return {
          container: styles.containerSmall,
          text: 10,
          barHeight: 4,
        };
      case 'large':
        return {
          container: styles.containerLarge,
          text: 20,
          barHeight: 8,
        };
      default:
        return {
          container: styles.containerMedium,
          text: 14,
          barHeight: 6,
        };
    }
  };

  const sizeStyles = getSizeStyles();
  const color = getColor();

  return (
    <View style={[styles.container, sizeStyles.container]}>
      {showLabel && (
        <Text
          variant="labelSmall"
          style={[styles.label, {fontSize: sizeStyles.text, color}]}>
          {percentage}% Match
        </Text>
      )}
      <ProgressBar
        progress={percentage / 100}
        color={color}
        style={[styles.progressBar, {height: sizeStyles.barHeight}]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 4,
  },
  containerSmall: {
    width: 60,
  },
  containerMedium: {
    width: 80,
  },
  containerLarge: {
    width: 120,
  },
  label: {
    fontWeight: '600',
  },
  progressBar: {
    borderRadius: 4,
  },
});

export default MatchPercentage;
