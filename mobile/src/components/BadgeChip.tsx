import React from 'react';
import {Chip} from 'react-native-paper';
import {StyleSheet} from 'react-native';
import {BADGE_NAMES} from '@shared/constants';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {BADGE_COLORS} from './badgeTheme';

/** Compact public badge chip (RN, Café Quotidien). Same contract as the web
 *  BadgeChip: `interest` is the API key; renders nothing when absent/unknown.
 *  `badgeCount` is the holder's total active badges; the chip shows the primary
 *  plus a "+N" overflow. Outlined crema "stamp" with a secondary seal glyph. */
export function BadgeChip({
  interest,
  badgeCount = 1,
}: {
  interest?: string | null;
  badgeCount?: number;
}) {
  const theme = useAppTheme();
  if (!interest) return null;
  const name = (BADGE_NAMES as Record<string, string>)[interest];
  if (!name) return null;
  const extra = badgeCount - 1;
  return (
    <Chip mode="outlined" compact icon="seal-variant" style={styles.chip} textStyle={[styles.text, {color: theme.colors.cremaText}]}>
      {name}
      {extra > 0 ? ` +${extra}` : ''}
    </Chip>
  );
}

const styles = StyleSheet.create({
  chip: {height: 26, borderColor: BADGE_COLORS.crema, backgroundColor: 'transparent'},
  text: {fontSize: 10, lineHeight: 14, letterSpacing: 0.4},
});

export default BadgeChip;
