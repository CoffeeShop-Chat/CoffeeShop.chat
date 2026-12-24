import React, {useState} from 'react';
import {Alert, ScrollView, StyleSheet} from 'react-native';
import {
  Button,
  Checkbox,
  Dialog,
  Portal,
  Text,
  TextInput,
} from 'react-native-paper';
import {useQueryClient} from '@tanstack/react-query';
import apiClient from '@services/apiClient';

const other = 'Something else (please explain below)';
const reasons = [
  'Bullying or harassment',
  'Threats of violence or harm',
  'Stalking or unwanted contact',
  'Self-harm or suicide content',
  'Inappropriate contact with minors',
  'Suspected underage account',
  'Sexual content or solicitation',
  'Doxxing (sharing personal information)',
  'Hate speech or discrimination',
  'Scams or fraudulent activity',
  'Spam or excessive messaging',
  other,
];

type Props = {
  userId: string;
  username: string;
  context: 'conversation' | 'profile';
  onDismiss: () => void;
  onSubmitted: (blocked: boolean) => void;
};

// Mount only while open, keyed to the target. No reason, note or consent
// should carry over to another person or to a later report.
export function UserReportDialog({
  userId,
  username,
  context,
  onDismiss,
  onSubmitted,
}: Props) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [details, setDetails] = useState('');
  const [blockUser, setBlockUser] = useState(false);
  const [pending, setPending] = useState(false);
  const needsDetails = selected.includes(other) && !details.trim();
  const disabled = pending || !selected.length || needsDetails;

  const submit = async () => {
    if (disabled) return;
    setPending(true);
    let blocked = false;
    try {
      const result = await apiClient.post<{blockApplied?: boolean}>(
        '/api/users/report',
        {
          reportedUserId: userId,
          contextType: context,
          reasons: selected,
          customReason: details.trim() || null,
          blockUser,
        },
      );
      blocked = result.blockApplied === true;
    } catch (error) {
      setPending(false);
      Alert.alert(
        'Report failed',
        error instanceof Error ? error.message : 'Please try again.',
      );
      return;
    }
    if (blocked) {
      for (const key of [
        'activeUsers',
        'conversations',
        'friends',
        'friend-requests',
        'ignoredUsers',
      ]) {
        queryClient.invalidateQueries({queryKey: [key]});
      }
    }
    const message = blocked
      ? 'This person can no longer message you.'
      : blockUser
      ? 'This server did not confirm the block. Use Ignore to block this person.'
      : 'Your report was sent for review. Reporting alone does not block messages.';
    onDismiss();
    onSubmitted(blocked);
    Alert.alert(blocked ? 'Reported and blocked' : 'Report submitted', message);
  };

  return (
    <Portal>
      <Dialog
        visible
        dismissable={!pending}
        onDismiss={onDismiss}
        style={styles.dialog}
      >
        <Dialog.Title>Report {username}</Dialog.Title>
        <Dialog.ScrollArea>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text variant="bodyMedium">
              Choose one or more reasons for review.
              {context === 'conversation' &&
                ' We attach up to 20 recent messages from both of you. Audio is excluded.'}
            </Text>
            {reasons.map(reason => (
              <Checkbox.Item
                mode="android"
                key={reason}
                label={reason}
                disabled={pending}
                status={selected.includes(reason) ? 'checked' : 'unchecked'}
                onPress={() =>
                  setSelected(current =>
                    current.includes(reason)
                      ? current.filter(item => item !== reason)
                      : [...current, reason],
                  )
                }
              />
            ))}
            <TextInput
              mode="outlined"
              multiline
              label={
                selected.includes(other)
                  ? 'Explain what happened'
                  : 'Details (optional)'
              }
              maxLength={500}
              disabled={pending}
              value={details}
              onChangeText={setDetails}
            />
            <Checkbox.Item
              mode="android"
              label="Also block this person"
              status={blockUser ? 'checked' : 'unchecked'}
              disabled={pending}
              onPress={() => setBlockUser(value => !value)}
            />
            <Text variant="bodySmall">
              Blocking stops their messages and removes any friendship.
            </Text>
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Button disabled={pending} onPress={onDismiss}>
            Cancel
          </Button>
          <Button disabled={disabled} loading={pending} onPress={submit}>
            {blockUser ? 'Report and block' : 'Submit report'}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({dialog: {maxHeight: '90%'}});
