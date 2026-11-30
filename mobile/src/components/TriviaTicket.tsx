import React, {useMemo} from 'react';
import {StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {useAppTheme, type AppTheme} from '@/theme/cafeQuotidien';
import {duelTokens} from '@/theme/duelTokens';
import type {TriviaTicketData} from '@utils/triviaTicket';

/**
 * TriviaBot "perforated ticket" — mobile counterpart of
 * client/src/components/chat/TriviaTicket.tsx. Renders a parsed TriviaBot
 * question as a stamp-headed ticket with tappable numbered answer tiles,
 * mirroring the numbered answer-tile treatment already built and
 * café-themed in DuelScreen's question ticket (screens/main/DuelScreen.tsx)
 * minus the duel-specific timer/scoring chrome. Tapping an option calls
 * onAnswer(n) — the caller sends the number as a normal chat message via
 * the existing send path.
 */
export interface TriviaTicketProps {
  data: TriviaTicketData;
  disabled: boolean;
  onAnswer: (n: number) => void;
}

export function TriviaTicket({data, disabled, onAnswer}: TriviaTicketProps) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <View style={styles.ticket}>
      <View style={styles.ticketHead}>
        <View style={styles.qBadge}>
          <Text style={styles.qBadgeText}>QUESTION</Text>
        </View>
        <View style={styles.spacer} />
        <Text style={styles.ticketMeta}>
          {data.difficulty} · {data.interest}
        </Text>
      </View>
      <Text style={styles.question}>{data.question}</Text>
      <View style={styles.divider} />
      <View style={styles.options}>
        {data.options.map((opt, i) => (
          <TouchableOpacity
            key={i}
            disabled={disabled}
            activeOpacity={0.8}
            onPress={() => onAnswer(i + 1)}
            style={[styles.option, disabled && styles.optionDim]}>
            <View style={styles.optKey}>
              <Text style={styles.optKeyText}>{i + 1}</Text>
            </View>
            <Text style={styles.optText}>{opt}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={styles.hint}>
        {disabled ? 'answered' : `tap an answer · or type 1–${data.options.length}`}
      </Text>
    </View>
  );
}

const makeStyles = (t: AppTheme) => {
  const d = duelTokens(t);
  return StyleSheet.create({
    ticket: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 14,
      backgroundColor: t.colors.surface,
      padding: 14,
      width: '100%',
    },
    ticketHead: {flexDirection: 'row', alignItems: 'center', gap: 8},
    spacer: {flex: 1},
    qBadge: {
      backgroundColor: t.colors.primary,
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    qBadgeText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9,
      color: t.colors.onPrimary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    ticketMeta: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: d.ink3,
      textTransform: 'uppercase',
    },
    question: {
      marginTop: 8,
      fontSize: 18,
      fontWeight: '600',
      color: t.colors.onSurface,
      lineHeight: 24,
    },
    divider: {
      borderTopWidth: 1,
      borderStyle: 'dashed',
      borderColor: t.colors.outline,
      marginVertical: 12,
    },
    options: {gap: 6},
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 10,
      backgroundColor: t.colors.background,
      paddingHorizontal: 10,
      paddingVertical: 10,
      minHeight: 40,
    },
    optionDim: {opacity: 0.7},
    optKey: {
      width: 20,
      height: 20,
      borderRadius: 5,
      backgroundColor: t.colors.secondary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    optKeyText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 11,
      color: t.colors.onSecondary,
    },
    optText: {flex: 1, fontSize: 14, color: t.colors.onSurface},
    hint: {
      marginTop: 10,
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: d.ink3,
      textAlign: 'center',
      textTransform: 'uppercase',
      letterSpacing: 1,
    },
  });
};

export default TriviaTicket;
