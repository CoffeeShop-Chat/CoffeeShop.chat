import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Button, Dialog, Icon, Portal, Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import {SIGN_OUT_FAILED, signOutCopy, type SignOutRisk} from '@utils/signOutCopy';

/**
 * The warning before signing out (Settings → Sign out). An account with no
 * email cannot be signed back in to, and the plain system alert it replaces
 * ("Are you sure you want to logout?") did not say so (found 2026-12-26).
 *
 * The safe choice is the easy one: "Sign out anyway" is a text button, last.
 * Design: docs/design/2026-12-26-ignored-list-and-sign-out-warning-claude-design-prompt.md
 */
export function SignOutDialog({
  visible,
  risk,
  username,
  serverName,
  busy,
  failed,
  onStay,
  onLinkEmail,
  onSignOut,
}: {
  visible: boolean;
  risk: SignOutRisk;
  username?: string | null;
  /** Only on a server other than the app's default one. */
  serverName?: string | null;
  busy: boolean;
  failed: boolean;
  onStay: () => void;
  onLinkEmail: () => void;
  onSignOut: () => void;
}) {
  const theme = useAppTheme();
  const copy = signOutCopy({risk, username, serverName});
  const body = [styles.body, {color: theme.colors.onSurface}];

  return (
    <Portal>
      <Dialog visible={visible} onDismiss={onStay} dismissable={!busy} testID="sign-out-dialog">
        <Dialog.Content style={styles.content}>
          <Eyebrow style={{color: theme.colors.onSurfaceVariant}}>{copy.eyebrow}</Eyebrow>
          <Text variant="headlineMedium" style={[styles.title, {color: theme.colors.onSurface}]}>
            {copy.title}
          </Text>
          <Text variant="bodyMedium" style={body}>
            {copy.lead}
          </Text>
          {copy.callout && (
            <WarnCallout icon="alert-outline" textColor={theme.colors.onSurface} testID="sign-out-consequence">
              {copy.callout}
            </WarnCallout>
          )}
          {copy.tail && (
            <Text variant="bodyMedium" style={body}>
              {copy.tail}
            </Text>
          )}
          {failed && (
            <View
              testID="sign-out-failed"
              accessibilityRole="alert"
              style={[styles.failed, {borderColor: theme.colors.error, backgroundColor: theme.colors.background}]}>
              <Icon source="alert-circle-outline" size={18} color={theme.colors.error} />
              <Text variant="bodySmall" style={[styles.failedText, {color: theme.colors.onSurface}]}>
                {SIGN_OUT_FAILED}
              </Text>
            </View>
          )}

          {risk === 'none' ? (
            <View style={styles.pair}>
              <Button
                testID="sign-out-stay"
                mode="outlined"
                disabled={busy}
                onPress={onStay}
                style={[styles.button, styles.pairButton]}
                contentStyle={styles.buttonContent}>
                Stay signed in
              </Button>
              <Button
                testID="sign-out-confirm"
                mode="contained"
                loading={busy}
                disabled={busy}
                onPress={onSignOut}
                style={[styles.button, styles.pairButton]}
                contentStyle={styles.buttonContent}>
                {busy ? 'Signing out…' : 'Sign out'}
              </Button>
            </View>
          ) : (
            <View style={styles.stack}>
              {risk === 'anonymous' && (
                <Button
                  testID="sign-out-link-email"
                  mode="contained"
                  disabled={busy}
                  onPress={onLinkEmail}
                  style={styles.button}
                  contentStyle={styles.buttonContent}>
                  Link an email
                </Button>
              )}
              <Button
                testID="sign-out-stay"
                mode={risk === 'anonymous' ? 'outlined' : 'contained'}
                disabled={busy}
                onPress={onStay}
                style={styles.button}
                contentStyle={styles.buttonContent}>
                Stay signed in
              </Button>
              <Button
                testID="sign-out-confirm"
                mode="text"
                textColor={theme.colors.onSurface}
                loading={busy}
                disabled={busy}
                onPress={onSignOut}
                contentStyle={styles.textButtonContent}>
                {busy ? 'Signing out…' : 'Sign out anyway'}
              </Button>
            </View>
          )}
        </Dialog.Content>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  content: {gap: 12, paddingTop: 24},
  title: {fontSize: 22, lineHeight: 26, marginTop: -4},
  body: {fontSize: 14.5, lineHeight: 21},
  failed: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  failedText: {flexShrink: 1},
  stack: {gap: 8, marginTop: 8},
  pair: {flexDirection: 'row', gap: 8, marginTop: 8},
  pairButton: {flex: 1},
  button: {borderRadius: 12},
  buttonContent: {height: 48},
  textButtonContent: {height: 44},
});
