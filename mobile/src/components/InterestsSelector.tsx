import React from 'react';
import {View, StyleSheet, TouchableOpacity} from 'react-native';
import {Text, Surface} from 'react-native-paper';
import {INTERESTS} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface InterestsSelectorProps {
  selectedInterests: string[];
  onToggleInterest: (interest: string) => void;
  minRequired?: number;
  maxAllowed?: number;
}

export function InterestsSelector({
  selectedInterests,
  onToggleInterest,
  minRequired = 3,
  maxAllowed = 5,
}: InterestsSelectorProps) {
  const theme = useAppTheme();

  const isSelected = (interest: string) => selectedInterests.includes(interest);
  const canSelect = selectedInterests.length < maxAllowed;

  const handleToggle = (interest: string) => {
    if (isSelected(interest)) {
      // Can always deselect
      onToggleInterest(interest);
    } else if (canSelect) {
      // Can select if under limit
      onToggleInterest(interest);
    }
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text variant="titleMedium" style={{color: theme.colors.onSurface}}>
          Select Your Interests
        </Text>
        <Text variant="bodySmall" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
          Choose {minRequired} to {maxAllowed} interests
        </Text>
        <Text
          variant="bodySmall"
          style={[
            styles.counter,
            {
              color:
                selectedInterests.length >= minRequired && selectedInterests.length <= maxAllowed
                  ? theme.colors.primary
                  : theme.colors.error,
            },
          ]}>
          {selectedInterests.length} / {maxAllowed} selected
        </Text>
      </View>

      {/* Interest Chips */}
      <View style={styles.chipsContainer}>
        {INTERESTS.map(interest => {
          const selected = isSelected(interest);
          const disabled = !selected && !canSelect;

          return (
            <TouchableOpacity
              key={interest}
              onPress={() => handleToggle(interest)}
              disabled={disabled}
              activeOpacity={0.7}>
              <Surface
                style={[
                  styles.chip,
                  {backgroundColor: 'transparent', borderColor: theme.colors.outline},
                  selected && {
                    backgroundColor: theme.colors.primaryContainer,
                    borderColor: theme.colors.primary,
                  },
                  disabled && styles.chipDisabled,
                ]}
                elevation={0}>
                <Text
                  style={[
                    styles.chipText,
                    {color: theme.colors.onSurface},
                    selected && {color: theme.colors.primary, fontWeight: '600'},
                    disabled && {color: theme.colors.onSurfaceVariant},
                  ]}>
                  {interest}
                </Text>
              </Surface>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Help Text */}
      {selectedInterests.length < minRequired && (
        <Text variant="bodySmall" style={[styles.helpText, {color: theme.colors.error}]}>
          Please select at least {minRequired - selectedInterests.length} more
          interest(s)
        </Text>
      )}
      {selectedInterests.length > maxAllowed && (
        <Text variant="bodySmall" style={[styles.helpText, {color: theme.colors.error}]}>
          Please deselect {selectedInterests.length - maxAllowed} interest(s)
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
  },
  header: {
    gap: 4,
  },
  subtitle: {},
  counter: {
    fontWeight: '600',
    marginTop: 4,
  },
  chipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    borderWidth: 1,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  chipText: {
    fontSize: 14,
  },
  helpText: {
    marginTop: -8,
  },
});

export default InterestsSelector;
