import React, {useMemo, useRef} from 'react';
import {Animated, PanResponder, Pressable, StyleSheet, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {
  SWIPE_REPLY_DISTANCE,
  claimsSwipe,
  shouldStartReply,
  swipeOffset,
} from '@utils/messageReply';

interface SwipeToReplyProps {
  /** Absent when this message cannot be replied to: the row is then left as it is. */
  onReply?: () => void;
  children: React.ReactNode;
}

/**
 * Wraps one message row. Dragging it to the right, or pressing and holding it,
 * starts a reply. The drag only counts when it is clearly sideways, so
 * scrolling the chat is untouched. A screen reader gets the same thing as a
 * "Reply" action on the message text (see MessageBubble).
 */
export function SwipeToReply({onReply, children}: SwipeToReplyProps) {
  const theme = useAppTheme();
  const drag = useRef(new Animated.Value(0)).current;

  const pan = useMemo(() => {
    const settle = () =>
      Animated.spring(drag, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 0,
        speed: 20,
      }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        !!onReply && claimsSwipe(gesture.dx, gesture.dy),
      onPanResponderMove: (_event, gesture) =>
        drag.setValue(swipeOffset(gesture.dx)),
      onPanResponderRelease: (_event, gesture) => {
        if (shouldStartReply(gesture.dx)) onReply?.();
        settle();
      },
      onPanResponderTerminate: settle,
    });
  }, [drag, onReply]);

  if (!onReply) return <>{children}</>;

  return (
    <View {...pan.panHandlers}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.arrow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.outline,
            opacity: drag.interpolate({
              inputRange: [0, SWIPE_REPLY_DISTANCE],
              outputRange: [0, 1],
              extrapolate: 'clamp',
            }),
          },
        ]}>
        <Icon name="reply" size={18} color={theme.colors.cremaText} />
      </Animated.View>
      <Animated.View style={{transform: [{translateX: drag}]}}>
        {/* Not one accessible element: the quote and the voice player inside
            must stay reachable on their own. */}
        <Pressable
          testID="reply-target"
          accessible={false}
          delayLongPress={350}
          onLongPress={onReply}>
          {children}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  arrow: {
    position: 'absolute',
    left: 12,
    top: '50%',
    marginTop: -18,
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default SwipeToReply;
