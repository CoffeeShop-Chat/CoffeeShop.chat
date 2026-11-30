import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Card, Text, ProgressBar} from 'react-native-paper';
import {useQuery} from '@tanstack/react-query';
import {BADGE_NAMES} from '@shared/constants';
import badgesApi from '@services/badgesApi';
import type {MyBadgeCategory} from '@services/badgesApi';
import {BadgeChip} from './BadgeChip';
import {useAppTheme} from '@/theme/cafeQuotidien';

/** Own badge-progress section (Profile screen, Café Quotidien element 3). Earned
 *  → crema chip + ACTIVE tag + success bar; dormant → DORMANT tag + reactivation
 *  copy; in-progress → name + crema bar + remaining-answers hint. Server is the
 *  sole authority on badge state — this only renders /api/me/badges. */
function ProgressRow({cat, minAnswers, minAccuracy}: {cat: MyBadgeCategory; minAnswers: number; minAccuracy: number}) {
  const theme = useAppTheme();
  const name = (BADGE_NAMES as Record<string, string>)[cat.interest] ?? cat.interest;
  const accPct = Math.round(cat.accuracy * 100);
  const minAccPct = Math.round(minAccuracy * 100);
  const earned = cat.state === 'active';
  const dormant = cat.state === 'dormant';
  const accMet = cat.accuracy >= minAccuracy;
  const remaining = minAnswers - cat.answerCount;

  return (
    <View
      style={[
        styles.row,
        {borderColor: theme.colors.outline, backgroundColor: theme.colors.surface},
        earned && {
          borderColor: theme.colors.primary,
          backgroundColor: theme.colors.primaryContainer,
        },
      ]}>
      <View style={styles.rowHeader}>
        {earned || dormant ? (
          <View style={dormant ? styles.dim : undefined}>
            <BadgeChip interest={cat.interest} />
          </View>
        ) : (
          <Text variant="bodyMedium" style={[styles.name, {color: theme.colors.onSurface}]}>
            {name}
          </Text>
        )}
        <View style={styles.spacer} />
        {earned && (
          <Text
            variant="labelSmall"
            style={[
              styles.tag,
              {color: theme.colors.onPrimary, backgroundColor: theme.colors.primary},
            ]}>
            ACTIVE
          </Text>
        )}
        {dormant && (
          <Text
            variant="labelSmall"
            style={[styles.tag, styles.tagGhost, {color: theme.colors.warn, borderColor: theme.colors.warn}]}>
            DORMANT
          </Text>
        )}
      </View>

      {dormant ? (
        <Text variant="bodySmall" style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
          Play a {cat.interest} duel to reactivate {name}.
        </Text>
      ) : (
        <>
          <View style={styles.statsRow}>
            <Text variant="bodySmall" style={[styles.stats, {color: theme.colors.onSurfaceVariant}]}>
              {cat.answerCount}/{minAnswers} answers
            </Text>
            <Text
              variant="bodySmall"
              style={[
                styles.stats,
                {color: accMet ? theme.colors.success : theme.colors.onSurfaceVariant},
              ]}>
              · {accPct}% accuracy
            </Text>
          </View>
          <ProgressBar
            progress={minAnswers > 0 ? Math.min(1, cat.answerCount / minAnswers) : 0}
            color={earned ? theme.colors.success : theme.colors.primary}
            style={styles.bar}
          />
          {!earned && (
            <Text variant="labelSmall" style={[styles.floor, {color: theme.colors.onSurfaceVariant}]}>
              {remaining > 0
                ? `${remaining} more answers to earn · ${minAccPct}% accuracy floor`
                : `answer floor met · keep accuracy ≥ ${minAccPct}%`}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

export function BadgeProgress() {
  const theme = useAppTheme();
  const {data} = useQuery({queryKey: ['/api/me/badges'], queryFn: badgesApi.mine});
  if (!data || data.categories.length === 0) return null;
  const {thresholds, isRegistered, categories} = data;
  const minAccPct = Math.round(thresholds.minAccuracy * 100);
  const order = {active: 0, none: 1, dormant: 2} as const;
  const sorted = [...categories].sort((a, b) => order[a.state] - order[b.state] || b.answerCount - a.answerCount);

  return (
    <Card style={[styles.card, {backgroundColor: theme.colors.surface}]} mode="elevated">
      <Card.Content style={styles.content}>
        <Text variant="titleMedium" style={{color: theme.colors.onSurface}}>
          Trivia Badges
        </Text>

        {!isRegistered && (
          <View
            style={[
              styles.banner,
              {borderColor: theme.colors.primary, backgroundColor: theme.colors.primaryContainer},
            ]}>
            <Text variant="bodySmall" style={[styles.bannerText, {color: theme.colors.onSurfaceVariant}]}>
              <Text style={[styles.bannerStrong, {color: theme.colors.onSurface}]}>
                Register to display earned badges.
              </Text>{' '}
              Your progress is tracked — link an account to show it off.
            </Text>
          </View>
        )}

        {sorted.map(c => (
          <ProgressRow key={c.interest} cat={c} minAnswers={thresholds.minAnswers} minAccuracy={thresholds.minAccuracy} />
        ))}

        <Text variant="labelSmall" style={[styles.footer, {color: theme.colors.onSurfaceVariant}]}>
          earn at {thresholds.minAnswers} answers · keep ≥{minAccPct}% accuracy
        </Text>
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {marginHorizontal: 16, marginVertical: 8, borderRadius: 18},
  content: {gap: 12},
  row: {gap: 6, padding: 12, borderRadius: 12, borderWidth: 1},
  rowHeader: {flexDirection: 'row', alignItems: 'center'},
  spacer: {flex: 1},
  name: {fontWeight: '600'},
  dim: {opacity: 0.7},
  tag: {
    fontSize: 9,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  tagGhost: {
    borderWidth: 1,
  },
  statsRow: {flexDirection: 'row', alignItems: 'baseline', gap: 4},
  stats: {},
  bar: {height: 6, borderRadius: 3},
  floor: {fontSize: 11},
  hint: {},
  banner: {padding: 12, borderRadius: 12, borderWidth: 1},
  bannerText: {lineHeight: 18},
  bannerStrong: {fontWeight: '700'},
  footer: {fontSize: 11, textAlign: 'center', marginTop: 2},
});

export default BadgeProgress;
