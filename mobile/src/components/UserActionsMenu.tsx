import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import {
  Button,
  IconButton,
  Modal,
  Portal,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type { UserWithInterests } from '@shared/schema';
import { useAppTheme } from '@/theme/cafeQuotidien';
import AvatarTile from './AvatarTile';
import {
  actionsFor,
  personSummary,
  shouldDismissSheet,
  shownInterests,
  type UserAction,
} from './userActionsDialog';

interface UserActionsMenuProps {
  visible: boolean;
  user: UserWithInterests;
  onDismiss: () => void;
  onMessage: () => void;
  onChallenge: () => void;
  onRate: () => void;
  onReport: () => void;
  onIgnore: () => void;
  /** Given only when the two are friends: adds "Remove friend". */
  onRemoveFriend?: () => void;
  /** Opened from inside the chat with this person: no "Send message" (you are
   *  already there). */
  inChat?: boolean;
  /** More about the person, shown between the interests and the actions. */
  children?: React.ReactNode;
}

/**
 * What you can do with a person, as a bottom sheet (design A of the "person
 * actions" canvas, 2026-12-25): who they are, one main action, the quiet
 * actions, then the two destructive ones apart. It replaced a centred dialog of
 * five equal buttons and a Cancel.
 *
 * The sheet is plain Views, not a Paper Surface: on iOS a Surface is two nested
 * painted views, which is what put a ghost layer beside chat bubbles.
 */
export function UserActionsMenu({
  visible,
  user,
  onDismiss,
  onMessage,
  onChallenge,
  onRate,
  onReport,
  onIgnore,
  onRemoveFriend,
  inChat = false,
  children,
}: UserActionsMenuProps) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const actions = actionsFor(user.username).filter(
    action => !(inChat && action === 'message'),
  );
  if (onRemoveFriend) actions.push('removeFriend');
  const { shown, more } = shownInterests(user.interests);

  // Swipe down to close. The sheet follows the finger; letting go either
  // closes it or springs it back. Only a vertical drag is claimed, so taps
  // still reach the buttons.
  const translateY = useRef(new Animated.Value(0)).current;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  useEffect(() => {
    if (visible) translateY.setValue(0);
  }, [visible, translateY]);
  const pan = useMemo(() => {
    const settle = () =>
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
      }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
      onPanResponderMove: (_event, gesture) =>
        translateY.setValue(Math.max(0, gesture.dy)),
      onPanResponderRelease: (_event, gesture) => {
        if (shouldDismissSheet(gesture.dy, gesture.vy)) onDismissRef.current();
        else settle();
      },
      onPanResponderTerminate: settle,
    });
  }, [translateY]);

  // Every action closes the sheet; the action itself opens whatever follows.
  const run = (action: () => void) => () => {
    action();
    onDismiss();
  };

  const row = (
    key: UserAction,
    label: string,
    icon: string,
    onPress: () => void,
    destructive: boolean,
    last: boolean,
  ) =>
    actions.includes(key) && (
      <TouchableRipple
        key={key}
        onPress={run(onPress)}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          styles.row,
          !last && {
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.colors.outline,
          },
        ]}
      >
        <View style={styles.rowInner}>
          <Icon
            name={icon}
            size={20}
            color={destructive ? theme.colors.error : theme.colors.cremaText}
          />
          <Text
            variant="bodyLarge"
            style={[
              styles.rowLabel,
              {
                color: destructive
                  ? theme.colors.error
                  : theme.colors.onSurface,
              },
            ]}
          >
            {label}
          </Text>
        </View>
      </TouchableRipple>
    );

  const group = {
    borderColor: theme.colors.outline,
    backgroundColor: theme.colors.background,
  };

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        // Paper keeps the modal inside the safe area; reach under the home
        // indicator so the sheet meets the bottom edge.
        contentContainerStyle={[styles.anchor, { bottom: -insets.bottom }]}
      >
        <Animated.View
          testID="person-sheet"
          {...pan.panHandlers}
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderTopColor: theme.colors.outline,
              paddingBottom: 16 + insets.bottom,
              transform: [{ translateY }],
            },
          ]}
        >
          <View
            style={[styles.handle, { backgroundColor: theme.colors.outline }]}
          />

          <View style={styles.header}>
            <AvatarTile
              name={user.username}
              avatarUrl={user.avatarUrl}
              size={56}
              radius={16}
              isBot={false}
            />
            <View style={styles.identity}>
              <Text
                variant="headlineMedium"
                numberOfLines={1}
                style={[styles.name, { color: theme.colors.onSurface }]}
              >
                {user.username}
              </Text>
              {!!personSummary(user) && (
                <Text
                  variant="bodySmall"
                  style={{ color: theme.colors.onSurfaceVariant }}
                >
                  {personSummary(user)}
                </Text>
              )}
            </View>
            <IconButton
              icon="close"
              size={20}
              iconColor={theme.colors.onSurfaceVariant}
              accessibilityLabel="Close"
              onPress={onDismiss}
              style={styles.close}
            />
          </View>

          {shown.length > 0 && (
            <View style={styles.chips}>
              {shown.map(interest => (
                <View
                  key={interest}
                  style={[styles.chip, { borderColor: theme.colors.outline }]}
                >
                  <Text
                    variant="bodySmall"
                    style={{ color: theme.colors.onSurface }}
                  >
                    {interest}
                  </Text>
                </View>
              ))}
              {more > 0 && (
                <View
                  style={[styles.chip, { borderColor: theme.colors.outline }]}
                >
                  <Text
                    variant="bodySmall"
                    style={{ color: theme.colors.cremaText }}
                  >
                    {`+${more}`}
                  </Text>
                </View>
              )}
            </View>
          )}

          {children}

          {actions.includes('message') && (
            <Button
              mode="contained"
              icon="message-text"
              onPress={run(onMessage)}
              accessibilityLabel="Send message"
              style={styles.primary}
              contentStyle={styles.primaryContent}
              labelStyle={styles.primaryLabel}
            >
              Send message
            </Button>
          )}

          <View style={[styles.group, group]}>
            {row(
              'challenge',
              'Challenge to a duel',
              'sword-cross',
              onChallenge,
              false,
              !actions.includes('rate'),
            )}
            {row('rate', 'Rate', 'star-outline', onRate, false, !onRemoveFriend)}
            {onRemoveFriend &&
              row(
                'removeFriend',
                'Remove friend',
                'account-minus-outline',
                onRemoveFriend,
                false,
                true,
              )}
          </View>

          <View style={[styles.group, styles.groupApart, group]}>
            {row('report', 'Report', 'flag-outline', onReport, true, false)}
            {row('ignore', 'Ignore', 'block-helper', onIgnore, true, true)}
          </View>
        </Animated.View>
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  sheet: {
    paddingTop: 8,
    paddingHorizontal: 20,
    // The filter sheet's corner, so the app's two sheets match.
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
  },
  header: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  identity: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    fontSize: 20,
    lineHeight: 26,
  },
  close: {
    margin: 0,
    width: 44,
    height: 44,
  },
  chips: {
    marginTop: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderRadius: 8,
  },
  primary: {
    marginTop: 16,
    borderRadius: 12,
  },
  primaryContent: {
    height: 52,
  },
  primaryLabel: {
    fontSize: 16,
  },
  group: {
    marginTop: 14,
    borderWidth: 1,
    borderRadius: 18,
    overflow: 'hidden',
  },
  groupApart: {
    marginTop: 10,
  },
  row: {
    height: 52,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  rowLabel: {
    fontSize: 15,
  },
});

export default UserActionsMenu;
