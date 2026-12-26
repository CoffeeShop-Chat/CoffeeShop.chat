import React, {useCallback, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {useNavigation, useFocusEffect} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  duelApi,
  type MyStats,
  type EnrichedDuel,
} from '@services/duelApi';
import {useAppTheme, type AppTheme} from '@/theme/cafeQuotidien';
import {duelTokens, initialOf, stampTint} from '@/theme/duelTokens';
import {foldFinished, splitDuels} from '@utils/duelSections';

// ── small stamp avatar (tinted rounded tile + initial) ───────────────────────
function StampAvatar({
  name,
  isBot,
  size = 40,
}: {
  name: string;
  isBot?: boolean;
  size?: number;
}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View
      style={[
        styles.stamp,
        {
          width: size,
          height: size,
          borderRadius: size * 0.28,
          backgroundColor: stampTint(name, isBot, theme),
        },
        // Dark-only hairline ring (sheet §2c) — stamps float on near-black.
        theme.dark && styles.stampRing,
      ]}>
      <Text style={[styles.stampGlyph, {fontSize: size * 0.45}]}>
        {initialOf(name)}
      </Text>
    </View>
  );
}

function statusChip(
  uiStatus: EnrichedDuel['uiStatus'],
  theme: AppTheme,
  tokens: ReturnType<typeof duelTokens>,
): {text: string; color: string; dot: boolean} {
  switch (uiStatus) {
    case 'waiting':
      return {text: 'Waiting', color: tokens.ink3, dot: true};
    case 'won':
      return {text: 'You won', color: theme.colors.success, dot: true};
    case 'lost':
      return {text: 'You lost', color: tokens.ink3, dot: true};
    case 'draw':
      return {text: 'Draw', color: theme.colors.warn, dot: true};
    case 'expired':
      return {text: 'Expired', color: tokens.ink3, dot: true};
    default:
      return {text: uiStatus, color: tokens.ink3, dot: false};
  }
}

function Rec({n, label, tone}: {n: number; label: string; tone: string}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.recCol}>
      <Text style={[styles.recNum, {color: tone}]}>{n}</Text>
      <Text style={styles.recLabel}>{label}</Text>
    </View>
  );
}

export function DuelsHubScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const theme = useAppTheme();
  const tokens = useMemo(() => duelTokens(theme), [theme]);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [stats, setStats] = useState<MyStats | null>(null);
  const [duels, setDuels] = useState<EnrichedDuel[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // "Finished" shows its five newest until asked for the rest.
  const [showAllFinished, setShowAllFinished] = useState(false);

  const refresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([
      duelApi
        .stats()
        .then(res => setStats(res.stats))
        .catch(() => {}),
      duelApi
        .list()
        .then(res => setDuels(res.duels))
        .catch(() => {}),
    ]).finally(() => setRefreshing(false));
  }, []);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  async function findDuel() {
    setLoading(true);
    try {
      const res = await duelApi.create({allowBot: true});
      navigation.navigate('Duel', {duelId: res.duel.id});
    } catch {
      // ignore; user can retry
    } finally {
      setLoading(false);
    }
  }

  async function playBot() {
    setLoading(true);
    try {
      const res = await duelApi.create({vsBot: true});
      navigation.navigate('Duel', {duelId: res.duel.id});
    } catch {
      // ignore; user can retry
    } finally {
      setLoading(false);
    }
  }

  function playRow(d: EnrichedDuel) {
    navigation.navigate('Duel', {duelId: d.id});
  }

  const hasStreak = !!stats && stats.currentWinStreak > 0;

  // Two sections: what is still in play (your turn first), and what is over.
  // The list used to be one, headed "active duels", finished ones included.
  const {inPlay, finished} = splitDuels(duels);
  const finishedShown = foldFinished(finished, showAllFinished);

  const renderRow = (d: EnrichedDuel, i: number) => {
    const name = d.isBotOpponent
      ? 'DuelBot'
      : d.opponentUsername ?? 'Opponent';
    const yourScore =
      d.uiStatus === 'your-turn' ? '—' : String(d.yourScore);
    const oppScore =
      d.opponentScore === null ? '—' : String(d.opponentScore);
    const chip = statusChip(d.uiStatus, theme, tokens);
    return (
      <View
        key={d.id}
        style={[styles.row, i > 0 && styles.rowBorder]}>
        <StampAvatar name={name} isBot={d.isBotOpponent} />
        <View style={styles.rowMain}>
          <View style={styles.rowNameLine}>
            <Text style={styles.rowName} numberOfLines={1}>
              {name}
            </Text>
            {d.isBotOpponent && (
              <View style={styles.botChip}>
                <Text style={styles.botChipText}>BOT</Text>
              </View>
            )}
          </View>
          <View style={styles.rowMetaLine}>
            <Text style={styles.rowScore}>
              {yourScore} · {oppScore}
            </Text>
            {!!d.meta && (
              <Text style={styles.rowMeta}> · {d.meta}</Text>
            )}
          </View>
        </View>
        {d.uiStatus === 'your-turn' ? (
          <TouchableOpacity
            style={styles.playBtn}
            onPress={() => playRow(d)}>
            <Text style={styles.playBtnText}>Play</Text>
          </TouchableOpacity>
        ) : (
          <View
            style={[styles.statusChip, {borderColor: theme.colors.outline}]}>
            {chip.dot && (
              <View
                style={[styles.dot, {backgroundColor: chip.color}]}
              />
            )}
            <Text style={[styles.statusChipText, {color: chip.color}]}>
              {chip.text}
            </Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, {paddingTop: insets.top + 12}]}
      refreshControl={undefined}>
      <View style={styles.refreshRow}>
        <Text style={styles.eyebrow}>—— trivia duels ——</Text>
        <TouchableOpacity onPress={refresh} disabled={refreshing}>
          <Text style={styles.refreshText}>
            {refreshing ? '…' : 'Refresh'}
          </Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.display}>The duelling table.</Text>

      {/* rating + record card */}
      <View style={styles.card}>
        <View style={styles.cardRow}>
          <View style={{flex: 1}}>
            <Text style={styles.monoCap}>your rating</Text>
            <Text style={styles.rating}>{stats?.glickoRating ?? '—'}</Text>
          </View>
          <View style={{alignItems: 'flex-end'}}>
            <View style={styles.recRow}>
              <Rec n={stats?.wins ?? 0} label="W" tone={theme.colors.success} />
              <Rec n={stats?.losses ?? 0} label="L" tone={tokens.ink3} />
              <Rec n={stats?.draws ?? 0} label="D" tone={theme.colors.onSurface} />
            </View>
            <View style={styles.streakChip}>
              <Text style={styles.streakText}>
                {hasStreak
                  ? `${stats!.currentWinStreak} win streak`
                  : 'no streak yet'}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Find a duel CTA */}
      <TouchableOpacity
        style={styles.cta}
        onPress={findDuel}
        disabled={loading}
        activeOpacity={0.85}>
        {loading ? (
          <ActivityIndicator color={theme.colors.onPrimary} />
        ) : (
          <>
            <Text style={styles.ctaTitle}>Find a duel</Text>
            <Text style={styles.ctaSub}>Play now →</Text>
          </>
        )}
      </TouchableOpacity>

      <Text style={{color: theme.colors.onSurfaceVariant, marginTop: 10}}>
        Ranked duels require both players to use verified mobile apps throughout. Otherwise you play casually without rating changes or Beans. Play without AI or outside help.
      </Text>
      {/* Practice stays within reach once the list has duels. The only
          "Play DuelBot" button used to be inside the empty state, so an
          account with one duel could never start a practice round again
          (founder, 2026-12-26: there on the emulator, missing on both phones). */}
      {duels.length > 0 && (
        <TouchableOpacity
          testID="duels-play-bot"
          accessibilityRole="button"
          style={[styles.ghostBtn, styles.practiceBtn]}
          onPress={playBot}
          disabled={loading}>
          <Text style={styles.ghostBtnText}>Play DuelBot</Text>
        </TouchableOpacity>
      )}
      {duels.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Text style={styles.emptyIconGlyph}>⚄</Text>
          </View>
          <Text style={styles.emptyTitle}>No duels yet.</Text>
          <Text style={styles.emptyBody}>
            Take on DuelBot for practice, or challenge someone from the Discover
            tab.
          </Text>
          <TouchableOpacity
            testID="duels-play-bot"
            accessibilityRole="button"
            style={styles.ghostBtn}
            onPress={playBot}
            disabled={loading}>
            <Text style={styles.ghostBtnText}>Play DuelBot</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          {/* An empty section is left out, heading and all. */}
          {inPlay.length > 0 && (
            <View testID="duels-in-play" style={styles.section}>
              <View style={styles.sectionHead}>
                <Text style={styles.monoCap}>in play</Text>
                <View style={styles.sectionLine} />
                <Text style={styles.sectionCount}>{inPlay.length}</Text>
              </View>
              <View style={styles.list}>{inPlay.map(renderRow)}</View>
            </View>
          )}
          {finished.length > 0 && (
            <View testID="duels-finished">
              <View style={styles.sectionHead}>
                <Text style={styles.monoCap}>finished</Text>
                <View style={styles.sectionLine} />
                <Text style={styles.sectionCount}>{finished.length}</Text>
              </View>
              <View style={styles.list}>
                {finishedShown.rows.map(renderRow)}
                {finishedShown.hiddenTotal !== null && (
                  <TouchableOpacity
                    testID="duels-show-all"
                    accessibilityRole="button"
                    style={styles.showAll}
                    onPress={() => setShowAllFinished(true)}>
                    <Text style={styles.showAllText}>
                      Show all {finishedShown.hiddenTotal}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const makeStyles = (t: AppTheme) => {
  const d = duelTokens(t);
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: t.colors.background},
    content: {padding: 22, paddingBottom: 48},
    refreshRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
    },
    refreshText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      color: d.ink3,
      textTransform: 'uppercase',
      letterSpacing: 1,
    },
    eyebrow: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      color: t.colors.primary,
      textTransform: 'uppercase',
      letterSpacing: 2,
    },
    display: {
      fontSize: 34,
      fontWeight: '700',
      color: t.colors.onSurface,
      marginBottom: 16,
    },
    card: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 16,
      backgroundColor: t.colors.surface,
      padding: 18,
      marginBottom: 16,
    },
    cardRow: {flexDirection: 'row', alignItems: 'flex-end', gap: 14},
    monoCap: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: d.ink3,
      textTransform: 'uppercase',
      letterSpacing: 1,
    },
    rating: {
      fontSize: 60,
      fontWeight: '800',
      color: t.colors.onSurface,
      marginTop: 2,
      lineHeight: 62,
    },
    recRow: {flexDirection: 'row', gap: 12, justifyContent: 'flex-end'},
    recCol: {alignItems: 'center'},
    recNum: {fontSize: 24, fontWeight: '700', lineHeight: 26},
    recLabel: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9,
      color: d.ink3,
      textTransform: 'uppercase',
    },
    streakChip: {
      marginTop: 10,
      backgroundColor: t.colors.primary,
      borderRadius: 6,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    streakText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onPrimary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    cta: {
      backgroundColor: t.colors.primary,
      borderRadius: 14,
      paddingHorizontal: 18,
      paddingVertical: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 22,
      minHeight: 56,
    },
    ctaTitle: {fontSize: 19, fontWeight: '700', color: t.colors.onPrimary},
    ctaSub: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 11,
      color: t.colors.onPrimary,
      opacity: 0.85,
      letterSpacing: 0.5,
    },
    sectionHead: {flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12},
    section: {marginBottom: 22},
    sectionLine: {flex: 1, height: 1, backgroundColor: t.colors.outline},
    showAll: {
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderTopWidth: 1,
      borderTopColor: t.colors.outline,
    },
    showAllText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: 'uppercase',
      color: t.colors.cremaText,
    },
    sectionCount: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 11, color: d.ink3},
    empty: {
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: t.colors.outline,
      borderRadius: 14,
      paddingHorizontal: 20,
      paddingVertical: 36,
      alignItems: 'center',
    },
    emptyIcon: {
      width: 64,
      height: 64,
      borderRadius: 16,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: t.colors.outline,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 14,
    },
    emptyIconGlyph: {fontSize: 26, color: d.ink3},
    emptyTitle: {fontSize: 24, fontWeight: '700', color: t.colors.onSurface, marginBottom: 8},
    emptyBody: {
      fontSize: 14,
      color: t.colors.onSurfaceVariant,
      textAlign: 'center',
      maxWidth: 260,
      marginBottom: 16,
      lineHeight: 20,
    },
    ghostBtn: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 10,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    ghostBtnText: {color: t.colors.onSurface, fontWeight: '600', fontSize: 14},
    practiceBtn: {alignItems: 'center', marginTop: 14, marginBottom: 22, minHeight: 44, justifyContent: 'center'},
    list: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 14,
      backgroundColor: t.colors.surface,
      overflow: 'hidden',
    },
    row: {flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14},
    rowBorder: {borderTopWidth: 1, borderTopColor: t.colors.outline},
    rowMain: {flex: 1, minWidth: 0},
    rowNameLine: {flexDirection: 'row', alignItems: 'center', gap: 8},
    rowName: {fontSize: 17, fontWeight: '700', color: t.colors.onSurface, flexShrink: 1},
    rowMetaLine: {flexDirection: 'row', alignItems: 'center', marginTop: 5},
    rowScore: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 12, color: t.colors.onSurface},
    rowMeta: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 10, color: d.ink3},
    botChip: {
      borderWidth: 1,
      borderColor: t.colors.primary,
      borderRadius: 4,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    botChipText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 8.5,
      color: t.colors.primary,
      textTransform: 'uppercase',
    },
    playBtn: {
      backgroundColor: t.colors.primary,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    playBtnText: {color: t.colors.onPrimary, fontWeight: '700', fontSize: 13},
    statusChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderRadius: 6,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    statusChipText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    dot: {width: 6, height: 6, borderRadius: 3},
    stamp: {alignItems: 'center', justifyContent: 'center'},
    stampRing: {borderWidth: 1, borderColor: t.colors.outline},
    stampGlyph: {color: t.colors.onPrimary, fontWeight: '700'},
  });
};

export default DuelsHubScreen;
