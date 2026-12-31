import React, {useMemo} from 'react';
import {StyleSheet, Text, TouchableOpacity} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useAppTheme, type AppTheme} from '@/theme/cafeQuotidien';
import {newBelowHint} from '@utils/chatWindow';

/**
 * Tells someone who is reading further up that messages have arrived below,
 * and takes them there. It floats over the lower right of the message list,
 * above the text box, clear of the start of any row beneath it. Design: the
 * "Earlier messages in a long chat" canvas.
 */
export function NewMessagesBelow({count, onPress}: {count: number; onPress: () => void}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  if (count < 1) return null;

  return (
    <TouchableOpacity
      style={styles.pill}
      activeOpacity={0.7}
      onPress={onPress}
      hitSlop={{top: 6, bottom: 6, left: 6, right: 6}}
      accessibilityRole="button"
      accessibilityLabel={newBelowHint(count)}>
      <Icon name="chevron-down" size={14} color={theme.colors.onPrimaryContainer} />
      <Text style={styles.text}>{count} new</Text>
    </TouchableOpacity>
  );
}

const makeStyles = (t: AppTheme) =>
  StyleSheet.create({
    pill: {
      position: 'absolute',
      right: 12,
      bottom: 8,
      height: 32,
      paddingHorizontal: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: t.colors.outline,
      backgroundColor: t.colors.primaryContainer,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    text: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: 'uppercase',
      color: t.colors.onPrimaryContainer,
    },
  });
