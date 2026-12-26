import React from 'react';
import {StyleSheet, View} from 'react-native';
import {IconButton, Text} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface ReplyBarProps {
  /** "Replying to WildLion10" */
  label: string;
  /** One line of the message being answered. */
  text: string;
  voice?: boolean;
  onCancel: () => void;
}

/**
 * The bar above the text box while a reply is being written: whom and what is
 * being answered, and a way out. Design: the "Reply to a message" canvas.
 */
export function ReplyBar({label, text, voice = false, onCancel}: ReplyBarProps) {
  const theme = useAppTheme();
  return (
    <View
      testID="reply-bar"
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.outline,
        },
      ]}>
      <Icon name="reply" size={20} color={theme.colors.cremaText} />
      <View style={styles.words}>
        <Text
          variant="labelSmall"
          numberOfLines={1}
          style={[styles.label, {color: theme.colors.cremaText}]}>
          {label}
        </Text>
        <View style={styles.line}>
          {voice && (
            <Icon
              name="microphone-outline"
              size={14}
              color={theme.colors.onSurfaceVariant}
            />
          )}
          <Text
            numberOfLines={1}
            style={[styles.text, {color: theme.colors.onSurfaceVariant}]}>
            {text}
          </Text>
        </View>
      </View>
      <IconButton
        testID="reply-cancel"
        icon="close"
        size={18}
        accessibilityLabel="Cancel reply"
        iconColor={theme.colors.onSurfaceVariant}
        onPress={onCancel}
        style={styles.cancel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 14,
    paddingRight: 2,
    paddingVertical: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  label: {
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  text: {
    flexShrink: 1,
    fontSize: 13.5,
    lineHeight: 18,
  },
  cancel: {
    margin: 0,
    width: 44,
    height: 44,
  },
});

export default ReplyBar;
