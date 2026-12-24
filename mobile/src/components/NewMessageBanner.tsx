import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, PanResponder, StyleSheet, View} from 'react-native';
import {Text, TouchableRipple} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useUser} from '@contexts/UserContext';
import {useWebSocket} from '@contexts/WebSocketContext';
import {navigate, navigationRef} from '@navigation/navigationService';
import {chatInChatsTab} from '@navigation/chatRoute';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {
  BANNER_VISIBLE_MS,
  bannerLabel,
  bannerPlacement,
  nextBanner,
  shouldShowBanner,
  type BannerRoute,
  type BannerState,
  type IncomingMessage,
} from '@utils/messageBanner';
import AvatarTile from './AvatarTile';

/**
 * A new message, announced inside the open app when the person is not looking
 * at that conversation. Mounted once, above the navigator (`App.tsx`). The
 * rules (when, how messages group, where it sits) are in `utils/messageBanner`;
 * the system notification covers the app being off screen.
 *
 * Plain Views on purpose: on iOS a Paper Surface is two painted layers.
 */
export function NewMessageBanner() {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const {user} = useUser();
  const {onMessage} = useWebSocket();
  const [state, setState] = useState<BannerState>(null);
  const [placement, setPlacement] = useState(bannerPlacement(undefined));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const entrance = useRef(new Animated.Value(0)).current;
  const showing = useRef(false);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    showing.current = false;
    setState(null);
  }, []);

  useEffect(
    () =>
      onMessage(raw => {
        const message = raw as unknown as IncomingMessage;
        const route = navigationRef.isReady()
          ? (navigationRef.getCurrentRoute() as BannerRoute | undefined)
          : undefined;
        if (!shouldShowBanner({message, myId: user?.id, route})) return;
        setPlacement(bannerPlacement(route));
        setState(current => nextBanner(current, message));
        // A further message changes the text in place and restarts the clock;
        // only a banner that was not showing slides in.
        if (!showing.current) {
          showing.current = true;
          entrance.setValue(0);
          Animated.timing(entrance, {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }).start();
        }
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(hide, BANNER_VISIBLE_MS);
      }),
    [onMessage, user?.id, entrance, hide],
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // Swipe up to dismiss. Only an upward drag is claimed, so a tap opens it.
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_event, gesture) =>
          gesture.dy < -6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy < -16) hide();
        },
      }),
    [hide],
  );

  if (!state) return null;

  const top = insets.top + placement.offset;
  const motion = {
    opacity: entrance,
    transform: [
      {translateY: entrance.interpolate({inputRange: [0, 1], outputRange: [-16, 0]})},
    ],
  };

  if (placement.form === 'compact') {
    const one = state.kind === 'one' && state.count === 1;
    return (
      <Animated.View
        pointerEvents="none"
        accessibilityLiveRegion="polite"
        style={[styles.compactWrap, {top}, motion]}>
        <View
          style={[
            styles.compact,
            {
              backgroundColor: theme.colors.primaryContainer,
              borderColor: theme.colors.outline,
            },
          ]}>
          <View style={[styles.dot, {backgroundColor: theme.colors.primary}]} />
          <Text
            variant="labelSmall"
            style={[styles.mono, {color: theme.colors.onPrimaryContainer}]}>
            {one ? '1 NEW MESSAGE' : 'NEW MESSAGES'}
          </Text>
        </View>
      </Animated.View>
    );
  }

  const open = () => {
    if (state.kind === 'one') {
      navigate('MainTabs', {
        screen: 'Chats',
        params: chatInChatsTab(state.senderId, state.username),
      });
    } else {
      navigate('MainTabs', {screen: 'Chats', params: {screen: 'ConversationsList'}});
    }
    hide();
  };

  return (
    <Animated.View
      {...pan.panHandlers}
      style={[
        styles.card,
        {
          top,
          backgroundColor: theme.colors.primaryContainer,
          borderColor: theme.colors.outline,
          shadowColor: theme.colors.shadow,
        },
        motion,
      ]}>
      <TouchableRipple
        testID="message-banner"
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={bannerLabel(state)}
        borderless
        style={styles.touch}>
        <View style={styles.row}>
          {state.kind === 'many' ? (
            <View style={[styles.people, {backgroundColor: theme.colors.primary}]}>
              <Icon name="message-text" size={20} color={theme.colors.onPrimary} />
            </View>
          ) : (
            <AvatarTile
              name={state.username}
              avatarUrl={state.avatarUrl}
              size={40}
              radius={11}
              isBot={state.isBot}
            />
          )}
          <View style={styles.text}>
            <View style={styles.titleRow}>
              <Text
                variant="headlineMedium"
                numberOfLines={1}
                style={[styles.title, {color: theme.colors.onSurface}]}>
                {state.kind === 'many'
                  ? `New messages from ${state.senderIds.length} people`
                  : state.username}
              </Text>
              {state.kind === 'one' && state.isBot && (
                <View
                  style={[styles.bot, {borderColor: theme.colors.onPrimaryContainer}]}>
                  <Text
                    variant="labelSmall"
                    style={[styles.botText, {color: theme.colors.onPrimaryContainer}]}>
                    BOT
                  </Text>
                </View>
              )}
              {state.kind === 'one' && state.count > 1 && (
                <Text
                  variant="labelSmall"
                  style={[
                    styles.mono,
                    styles.count,
                    {color: theme.colors.onPrimaryContainer},
                  ]}>
                  {`${state.count} NEW`}
                </Text>
              )}
            </View>
            <View style={styles.previewRow}>
              {state.kind === 'one' && state.isVoice && (
                <Icon
                  name="microphone-outline"
                  size={15}
                  color={theme.colors.onSurfaceVariant}
                />
              )}
              <Text
                variant="bodySmall"
                numberOfLines={1}
                style={[styles.preview, {color: theme.colors.onSurfaceVariant}]}>
                {state.kind === 'many' ? 'Opens Chats' : state.preview}
              </Text>
            </View>
          </View>
        </View>
      </TouchableRipple>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 12,
    right: 12,
    minHeight: 64,
    borderWidth: StyleSheet.hairlineWidth,
    // The card radius, as on the Discover and Feed cards.
    borderRadius: 18,
    overflow: 'hidden',
    elevation: 6,
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: {width: 0, height: 4},
  },
  touch: {
    padding: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  people: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  bot: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 5,
  },
  botText: {
    fontSize: 9.5,
    lineHeight: 14,
    letterSpacing: 1,
  },
  mono: {
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 1.2,
  },
  count: {
    marginLeft: 'auto',
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  preview: {
    flexShrink: 1,
    fontSize: 13.5,
    lineHeight: 18,
  },
  compactWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
});

export default NewMessageBanner;
