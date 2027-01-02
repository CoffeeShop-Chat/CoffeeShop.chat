import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Button, Chip, ActivityIndicator, Text} from 'react-native-paper';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {friendsApi, friendStatusQuery, type FriendStatus} from '@services/friendsApi';
import {refreshFriendState} from '@services/friendState';
import {onlyTheyCanAsk} from '@utils/removeFriendCopy';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface AddFriendProps {
  /** The OTHER user's id (the person we may befriend). */
  userId: string;
  /** Their name, for the line under a button that cannot be used. */
  username?: string;
  /** Render a tighter affordance for inline use in list rows. */
  compact?: boolean;
}

/**
 * The 4-state inline friend affordance, mirroring the web AddFriend control.
 *
 * States (from GET /api/friends/status/:userId):
 *  - none         → "Add friend" outlined button → send(); greyed out, with
 *                   the reason, when only the other person may ask
 *  - pending_out  → quiet "Requested" chip + "Cancel" text button → remove()
 *  - pending_in   → "Accept" (contained) + "Decline" (text) → accept()/decline()
 *  - friends      → quiet "Friends ✓" chip (not a prominent CTA)
 *
 * While loading, or on any error (incl. 403), renders null — graceful degrade.
 * No presence / location / distance is ever shown here.
 */
export function AddFriend({userId, username, compact = false}: AddFriendProps) {
  const theme = useAppTheme();
  const queryClient = useQueryClient();

  const {data, isLoading, isError} = useQuery(friendStatusQuery(userId));

  const invalidate = () => refreshFriendState(queryClient, userId);

  const sendMutation = useMutation({
    mutationFn: () => friendsApi.send(userId),
    onSuccess: invalidate,
    // A refusal can mean that the other person has declined or removed this
    // one since the state was read.
    onError: invalidate,
  });
  const removeMutation = useMutation({
    mutationFn: () => friendsApi.remove(userId),
    onSuccess: invalidate,
  });
  const acceptMutation = useMutation({
    mutationFn: () => friendsApi.accept(userId),
    onSuccess: invalidate,
  });
  const declineMutation = useMutation({
    mutationFn: () => friendsApi.decline(userId),
    onSuccess: invalidate,
  });

  const busy =
    sendMutation.isPending ||
    removeMutation.isPending ||
    acceptMutation.isPending ||
    declineMutation.isPending;

  if (isLoading) {
    return <ActivityIndicator size="small" style={styles.spinner} />;
  }
  // Graceful degrade on error / 403 / forbidden self-targets.
  if (isError || !data) {
    return null;
  }

  const status: FriendStatus = data.status;

  if (status === 'friends') {
    return (
      <Chip compact icon="check" style={styles.quietChip}>
        Friends
      </Chip>
    );
  }

  if (status === 'pending_in') {
    return (
      <View style={styles.row}>
        <Button
          mode="contained"
          compact={compact}
          loading={acceptMutation.isPending}
          disabled={busy}
          onPress={() => acceptMutation.mutate()}>
          Accept
        </Button>
        <Button
          mode="text"
          compact={compact}
          disabled={busy}
          onPress={() => declineMutation.mutate()}>
          Decline
        </Button>
      </View>
    );
  }

  if (status === 'pending_out') {
    return (
      <View style={styles.row}>
        <Chip compact style={styles.quietChip}>
          Requested
        </Chip>
        <Button
          mode="text"
          compact
          loading={removeMutation.isPending}
          disabled={busy}
          onPress={() => removeMutation.mutate()}>
          Cancel
        </Button>
      </View>
    );
  }

  // status === 'none'
  if (data.canRequest === false) {
    const why = onlyTheyCanAsk(username);
    return (
      <View style={styles.locked}>
        <Button mode="outlined" compact={compact} icon="account-plus" disabled accessibilityHint={why}>
          Add friend
        </Button>
        <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
          {why}
        </Text>
      </View>
    );
  }
  return (
    <Button
      mode="outlined"
      compact={compact}
      icon="account-plus"
      loading={sendMutation.isPending}
      disabled={busy}
      onPress={() => sendMutation.mutate()}>
      Add friend
    </Button>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  locked: {
    alignItems: 'flex-start',
    gap: 6,
  },
  quietChip: {
    backgroundColor: 'transparent',
  },
  spinner: {
    marginHorizontal: 8,
  },
});

export default AddFriend;
