import React from 'react';
import {StyleSheet, View} from 'react-native';
import {ActivityIndicator, Button, Icon, Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import {formatCountdown, type RefusalKind} from '@utils/signupHold';

interface SignupHoldPanelProps {
  kind: RefusalKind;
  /** Sign-up attempts refused so far, this one included. */
  tries: number;
  secondsLeft: number;
  totalSeconds: number;
  /** A retry is in flight. */
  trying: boolean;
  /** The location option the person picked, in the selector's own words. */
  choice: string;
  onRetry: () => void;
  onHaveAccount: () => void;
}

/**
 * Takes the place of the location selector and the "Start brewing" button when
 * the last sign-up was refused for a reason that is not the person's fault:
 * every place is taken ("full"), or their network address is at this hour's
 * limit ("network"). Their answers stay with the screen that renders this.
 * Design: docs/design/2026-12-23-signup-full-states-claude-design-prompt.md.
 */
export function SignupHoldPanel({
  kind, tries, secondsLeft, totalSeconds, trying, choice, onRetry, onHaveAccount,
}: SignupHoldPanelProps) {
  const theme = useAppTheme();
  const elapsed = totalSeconds > 0 ? Math.min(100, Math.max(0, (1 - secondsLeft / totalSeconds) * 100)) : 0;

  return (
    <View>
      {/* The person's choice, collapsed: proof that nothing was lost. */}
      <View testID="row-choice-kept" style={[styles.kept, {borderColor: theme.colors.outline}]}>
        <Text variant="bodyLarge" style={styles.keptLabel}>{choice}</Text>
        <View style={[styles.stamp, {borderColor: theme.colors.outline}]}>
          <Icon source="check" size={12} color={theme.colors.onSurfaceVariant} />
          <Text variant="labelSmall" style={{color: theme.colors.onSurfaceVariant}}>KEPT</Text>
        </View>
      </View>
      <View style={[styles.divider, {backgroundColor: theme.colors.outline}]} />

      {kind === 'full' ? (
        <View testID="signup-hold-full">
          <Eyebrow>tables full</Eyebrow>
          <Text variant="headlineMedium" style={styles.heading}>All tables are full</Text>
          <Text variant="bodyMedium" style={{color: theme.colors.onSurfaceVariant}}>
            We've kept your details. A seat usually opens within a couple of minutes, and we'll try again for you.
          </Text>

          <View style={styles.status} accessibilityLiveRegion="polite">
            {trying ? (
              <View style={styles.inFlight}>
                <ActivityIndicator size={14} color={theme.colors.onSurface} />
                <Text testID="text-hold-status" variant="labelSmall" style={styles.statusLine}>
                  Looking for a seat…
                </Text>
              </View>
            ) : (
              <>
                {tries > 1 && (
                  <Text testID="text-hold-still-full" variant="bodyMedium" style={styles.stillFull}>
                    Still full. Tried {tries} times so far.
                  </Text>
                )}
                <Text testID="text-hold-status" variant="labelSmall" style={styles.statusLine}>
                  Trying again in {formatCountdown(secondsLeft)}
                </Text>
              </>
            )}
            <View style={[styles.track, {backgroundColor: theme.colors.surfaceVariant}]}>
              {!trying && (
                <View style={[styles.trackFill, {width: `${elapsed}%`, backgroundColor: theme.colors.primary}]} />
              )}
            </View>
          </View>

          <Button
            mode="contained"
            onPress={onRetry}
            loading={trying}
            disabled={trying}
            style={styles.primary}
            contentStyle={styles.primaryContent}
            testID="button-try-now">
            Try now
          </Button>
        </View>
      ) : (
        <View testID="signup-hold-network">
          <Eyebrow>busy network</Eyebrow>
          <Text variant="headlineMedium" style={styles.heading}>Your network is full for this hour</Text>
          <WarnCallout icon="wifi" textColor={theme.colors.onSurface} testID="callout-network-limit">
            This network address has reached this hour's limit. Your details are kept. Switch between Wi-Fi and
            mobile data, or come back within the hour.
          </WarnCallout>
          <Button
            mode="contained"
            onPress={onRetry}
            loading={trying}
            disabled={trying}
            style={styles.primary}
            contentStyle={styles.primaryContent}
            testID="button-try-again">
            Try again
          </Button>
        </View>
      )}

      <Button
        mode="text"
        textColor={theme.colors.cremaText}
        onPress={onHaveAccount}
        style={styles.secondary}
        contentStyle={styles.secondaryContent}
        testID="button-have-account">
        I already have an account
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  kept: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingLeft: 16,
    paddingRight: 12,
    borderWidth: 1,
    borderRadius: 12,
  },
  keptLabel: {flex: 1},
  stamp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  divider: {height: 1, marginVertical: 16},
  heading: {fontSize: 24, lineHeight: 32, marginTop: 6, marginBottom: 8},
  status: {marginTop: 16},
  inFlight: {flexDirection: 'row', alignItems: 'center', gap: 8},
  stillFull: {fontWeight: '500', marginBottom: 6},
  statusLine: {fontSize: 12, lineHeight: 16},
  track: {height: 4, borderRadius: 2, marginTop: 8, overflow: 'hidden'},
  trackFill: {height: 4},
  primary: {marginTop: 16, borderRadius: 14, minHeight: 48},
  primaryContent: {height: 48},
  secondary: {marginTop: 4},
  secondaryContent: {minHeight: 44},
});
