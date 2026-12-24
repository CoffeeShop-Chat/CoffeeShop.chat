import React from 'react';
import {StyleSheet, useWindowDimensions} from 'react-native';
import {Button, Dialog, Portal, useTheme} from 'react-native-paper';
import {actionsDialogStyle, actionsFor} from './userActionsDialog';

interface UserActionsMenuProps {
  visible: boolean;
  username: string;
  userId: string;
  onDismiss: () => void;
  onMessage: () => void;
  onChallenge: () => void;
  onRate: () => void;
  onReport: () => void;
  onIgnore: () => void;
}

export function UserActionsMenu({
  visible,
  username,
  userId: _userId,
  onDismiss,
  onMessage,
  onChallenge,
  onRate,
  onReport,
  onIgnore,
}: UserActionsMenuProps) {
  const theme = useTheme();
  const {width} = useWindowDimensions();
  const actions = actionsFor(username);

  return (
    <Portal>
      <Dialog
        visible={visible}
        onDismiss={onDismiss}
        style={actionsDialogStyle(width)}>
        <Dialog.Title>Actions for {username}</Dialog.Title>
        <Dialog.Content style={styles.content}>
          {/* Message */}
          <Button
            mode="contained"
            icon="message-text"
            onPress={() => {
              onMessage();
              onDismiss();
            }}
            style={styles.button}>
            Send Message
          </Button>

          {/* Challenge to a duel */}
          {actions.includes('challenge') && (
            <Button
              mode="outlined"
              icon="sword-cross"
              onPress={() => {
                onChallenge();
                onDismiss();
              }}
              style={styles.button}>
              Challenge to a duel
            </Button>
          )}

          {/* Rate */}
          {actions.includes('rate') && (
            <Button
              mode="outlined"
              icon="star"
              onPress={() => {
                onRate();
                onDismiss();
              }}
              style={styles.button}>
              Rate User
            </Button>
          )}

          {/* Report */}
          {actions.includes('report') && (
            <Button
              mode="outlined"
              icon="flag"
              onPress={() => {
                onReport();
                onDismiss();
              }}
              style={styles.button}
              textColor={theme.colors.error}>
              Report User
            </Button>
          )}

          {/* Ignore */}
          {actions.includes('ignore') && (
            <Button
              mode="outlined"
              icon="block-helper"
              onPress={() => {
                onIgnore();
                onDismiss();
              }}
              style={styles.button}
              textColor={theme.colors.error}>
              Ignore User
            </Button>
          )}
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss}>Cancel</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 12,
  },
  button: {
    borderRadius: 8,
  },
});

export default UserActionsMenu;
