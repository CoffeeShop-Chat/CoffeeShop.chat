import React, {useMemo} from 'react';
import {StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useAppTheme, type AppTheme} from '@/theme/cafeQuotidien';

/**
 * What stands above the oldest message a chat shows: the offer to show earlier
 * ones, or the mark of the conversation's beginning. Design: the "Earlier
 * messages in a long chat" canvas (docs/design/2027-01-01-chat-earlier-messages-
 * claude-design-prompt.md). The rules for which state applies are in
 * utils/chatWindow.ts.
 */
export function EarlierMessages({
  state,
  onShow,
}: {
  state: 'more' | 'beginning' | 'none';
  onShow: () => void;
}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  if (state === 'none') return null;

  if (state === 'beginning') {
    return (
      <View style={styles.beginning} accessible accessibilityRole="text">
        <View style={styles.rule} />
        <Text style={styles.beginningText}>Beginning of this conversation</Text>
        <View style={styles.rule} />
      </View>
    );
  }

  return (
    <TouchableOpacity
      style={styles.more}
      activeOpacity={0.6}
      onPress={onShow}
      accessibilityRole="button"
      accessibilityLabel="Show earlier messages">
      <View style={styles.rule} />
      <Icon name="chevron-up" size={14} color={theme.colors.cremaText} />
      <Text style={styles.moreText}>Show earlier messages</Text>
      <View style={styles.rule} />
    </TouchableOpacity>
  );
}

const makeStyles = (t: AppTheme) =>
  StyleSheet.create({
    more: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 12,
    },
    beginning: {
      minHeight: 32,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 12,
    },
    rule: {
      flex: 1,
      borderTopWidth: 1,
      borderStyle: 'dashed',
      borderColor: t.colors.outline,
    },
    moreText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: 'uppercase',
      color: t.colors.cremaText,
    },
    beginningText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      letterSpacing: 1.4,
      textTransform: 'uppercase',
      color: t.colors.onSurfaceVariant,
    },
  });
