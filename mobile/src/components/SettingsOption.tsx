import React from 'react';
import {View, StyleSheet, TouchableOpacity} from 'react-native';
import {Text, Icon, Switch} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface SettingsOptionProps {
  icon?: string;
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  showChevron?: boolean;
  /** The mark at the end of a tappable row; `open-in-new` for one that leaves the app. */
  trailingIcon?: string;
  /** `warn` for a second line that reports something missing. */
  subtitleTone?: 'default' | 'warn';
  type?: 'default' | 'switch' | 'danger';
  switchValue?: boolean;
  onSwitchChange?: (value: boolean) => void;
  disabled?: boolean;
}

export function SettingsOption({
  icon,
  title,
  subtitle,
  value,
  onPress,
  showChevron = true,
  trailingIcon = 'chevron-right',
  subtitleTone = 'default',
  type = 'default',
  switchValue,
  onSwitchChange,
  disabled = false,
}: SettingsOptionProps) {
  const theme = useAppTheme();

  const getTitleColor = () => {
    if (disabled) return theme.colors.onSurfaceVariant;
    if (type === 'danger') return theme.colors.error;
    return theme.colors.onSurface;
  };

  const iconColor =
    type === 'danger' ? theme.colors.error : theme.colors.onSurfaceVariant;

  const content = (
    <View
      style={[
        styles.container,
        {backgroundColor: theme.colors.surface},
        disabled && styles.containerDisabled,
      ]}>
      {/* Left Section */}
      <View style={styles.leftSection}>
        {icon && (
          <View style={styles.iconContainer}>
            <Icon source={icon} size={22} color={iconColor} />
          </View>
        )}

        <View style={styles.textContainer}>
          <Text variant="bodyLarge" style={[styles.title, {color: getTitleColor()}]}>
            {title}
          </Text>
          {subtitle && (
            <Text
              variant="bodySmall"
              style={[
                styles.subtitle,
                {
                  color:
                    subtitleTone === 'warn'
                      ? theme.colors.warnText
                      : theme.colors.onSurfaceVariant,
                },
              ]}>
              {subtitle}
            </Text>
          )}
        </View>
      </View>

      {/* Right Section */}
      <View style={styles.rightSection}>
        {type === 'switch' && onSwitchChange ? (
          <Switch
            value={switchValue}
            onValueChange={onSwitchChange}
            color={theme.colors.primary}
            disabled={disabled}
          />
        ) : (
          <>
            {value && (
              <Text variant="bodyMedium" style={[styles.value, {color: theme.colors.onSurfaceVariant}]}>
                {value}
              </Text>
            )}
            {showChevron && onPress && (
              <Icon source={trailingIcon} size={20} color={theme.colors.onSurfaceVariant} />
            )}
          </>
        )}
      </View>
    </View>
  );

  if (type === 'switch' || !onPress || disabled) {
    return content;
  }

  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} activeOpacity={0.7}>
      {content}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 64,
  },
  containerDisabled: {
    opacity: 0.5,
  },
  leftSection: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  iconContainer: {
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  textContainer: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontWeight: '600',
    fontSize: 14.5,
  },
  subtitle: {
    fontSize: 13,
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 12,
  },
  value: {
    fontSize: 14,
  },
});

export default SettingsOption;
