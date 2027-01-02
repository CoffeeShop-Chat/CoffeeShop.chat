import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Button, Dialog, Icon, Portal, Text} from 'react-native-paper';
import {useMutation, useQueryClient} from '@tanstack/react-query';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {friendsApi} from '@services/friendsApi';
import {refreshFriendState} from '@services/friendState';
import {
  REMOVE_FRIEND_AFTER,
  REMOVE_FRIEND_BODY,
  removeFriendFailed,
  removeFriendTitle,
} from '@utils/removeFriendCopy';

/**
 * Asks once before a friendship ends: the person who ends it cannot restore it
 * alone. Mount it only while it is open, so a failure is not shown again the
 * next time. The button is not red: red stays with Report and Ignore.
 * Design: docs/design/2027-01-02-remove-friend-claude-design-prompt.md
 */
export function RemoveFriendDialog({
  userId,
  username,
  onDismiss,
  onRemoved,
}: {
  userId: string;
  username: string;
  onDismiss: () => void;
  onRemoved?: () => void;
}) {
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => friendsApi.remove(userId),
    onSuccess: () => {
      refreshFriendState(queryClient, userId);
      onRemoved?.();
      onDismiss();
    },
  });
  const busy = remove.isPending;

  return (
    <Portal>
      <Dialog visible onDismiss={onDismiss} dismissable={!busy} testID="remove-friend-dialog">
        <Dialog.Content style={styles.content}>
          <Eyebrow style={{color: theme.colors.onSurfaceVariant}}>Friends</Eyebrow>
          <Text variant="headlineMedium" style={[styles.title, {color: theme.colors.onSurface}]}>
            {removeFriendTitle(username)}
          </Text>
          <Text variant="bodyMedium" style={[styles.body, {color: theme.colors.onSurface}]}>
            {REMOVE_FRIEND_BODY}
          </Text>
          <Text variant="bodyMedium" style={[styles.body, {color: theme.colors.onSurface}]}>
            {REMOVE_FRIEND_AFTER}
          </Text>
          {remove.isError && (
            <View
              testID="remove-friend-failed"
              accessibilityRole="alert"
              style={[styles.failed, {borderColor: theme.colors.error, backgroundColor: theme.colors.background}]}>
              <Icon source="alert-circle-outline" size={18} color={theme.colors.error} />
              <Text variant="bodySmall" style={[styles.failedText, {color: theme.colors.onSurface}]}>
                {removeFriendFailed(username)}
              </Text>
            </View>
          )}
          <View style={styles.pair}>
            <Button
              testID="remove-friend-cancel"
              mode="outlined"
              disabled={busy}
              onPress={onDismiss}
              style={styles.button}
              contentStyle={styles.buttonContent}
              labelStyle={styles.label}>
              Cancel
            </Button>
            <Button
              testID="remove-friend-confirm"
              mode="contained"
              loading={busy}
              disabled={busy}
              onPress={() => remove.mutate()}
              style={styles.button}
              contentStyle={styles.buttonContent}
              labelStyle={styles.label}>
              {busy ? 'Removing…' : 'Remove friend'}
            </Button>
          </View>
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
  pair: {flexDirection: 'row', gap: 8, marginTop: 8},
  button: {flex: 1, borderRadius: 12},
  buttonContent: {height: 48},
  // Paper's 24 cuts "Remove friend" off on a 360 wide phone.
  label: {marginHorizontal: 12},
});
