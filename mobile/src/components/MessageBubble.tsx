import React from 'react';
import {Pressable, View, StyleSheet} from 'react-native';
import {Text} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {Message} from '../types/schema';
import {AudioPlayer} from './AudioPlayer';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface MessageBubbleProps {
  message: Message;
  isOwnMessage: boolean;
  showTimestamp?: boolean;
  // Audio playback props
  isPlaying?: boolean;
  currentPosition?: number;
  onPlayPause?: () => void;
  /** The message this one answers, as shown at the top of the bubble. */
  quote?: MessageQuote | null;
  onPressQuote?: () => void;
  /** Ringed for a moment after a tap on a quote that points here. */
  highlighted?: boolean;
  /** Offered to a screen reader as a "Reply" action on the message text. */
  onReply?: () => void;
}

export interface MessageQuote {
  /** "You" or the other person's name. */
  name: string;
  text: string;
  voice: boolean;
  /** The whole quote as one sentence, for a screen reader. */
  label: string;
}

const REPLY_ACTION = [{name: 'reply', label: 'Reply'}];

export function MessageBubble({
  message,
  isOwnMessage,
  showTimestamp = true,
  isPlaying = false,
  currentPosition = 0,
  onPlayPause,
  quote = null,
  onPressQuote,
  highlighted = false,
  onReply,
}: MessageBubbleProps) {
  const theme = useAppTheme();

  // Check if this is an audio message
  const isAudioMessage = message.messageType === 'audio' && message.audioData;

  // Format timestamp
  const formatTime = (date: Date | string | null | undefined) => {
    if (!date) return '';
    const messageDate = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - messageDate.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;

    // Show date if older than 24h
    return messageDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <View
      style={[
        styles.container,
        isOwnMessage ? styles.ownMessageContainer : styles.otherMessageContainer,
      ]}>
      {/* A plain View, not a Paper Surface: on iOS a Surface is two nested
          views that both carry the background, and the 78% width limit reached
          only the inner one, so the outer one showed to the right of a received
          bubble like a shadow. */}
      <View
        style={[
          styles.bubble,
          isOwnMessage
            ? {...styles.ownBubble, backgroundColor: theme.colors.primary}
            : {
                ...styles.otherBubble,
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.outline,
              },
        ]}>
        {highlighted && (
          <View
            testID="message-ring"
            pointerEvents="none"
            style={[styles.ring, {borderColor: theme.colors.primary}]}
          />
        )}
        {quote && (
          <Pressable
            testID="message-quote"
            accessibilityRole="button"
            accessibilityLabel={quote.label}
            onPress={onPressQuote}
            style={[
              styles.quote,
              !isOwnMessage && {backgroundColor: theme.colors.surfaceVariant},
            ]}>
            {/* On the crema bubble the quote is the bubble darkened with ink,
                so the light text keeps its contrast. A separate layer, so the
                words are not faded with it. */}
            {isOwnMessage && (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  styles.quoteTint,
                  theme.dark ? styles.quoteTintDark : styles.quoteTintLight,
                  {
                    backgroundColor: theme.dark
                      ? theme.colors.onPrimary
                      : theme.colors.onSurface,
                  },
                ]}
              />
            )}
            <Text
              variant="labelSmall"
              numberOfLines={1}
              style={[
                styles.quoteName,
                {
                  color: isOwnMessage
                    ? theme.colors.onPrimary
                    : theme.colors.onSurface,
                },
              ]}>
              {quote.name}
            </Text>
            <View style={styles.quoteLine}>
              {quote.voice && (
                <Icon
                  name="microphone-outline"
                  size={14}
                  color={
                    isOwnMessage
                      ? theme.colors.onPrimary
                      : theme.colors.onSurfaceVariant
                  }
                />
              )}
              <Text
                numberOfLines={1}
                style={[
                  styles.quoteText,
                  {
                    color: isOwnMessage
                      ? theme.colors.onPrimary
                      : theme.colors.onSurfaceVariant,
                  },
                ]}>
                {quote.text}
              </Text>
            </View>
          </Pressable>
        )}
        {/* Message Content - Audio or Text */}
        {isAudioMessage ? (
          <AudioPlayer
            duration={message.audioDuration || 0}
            isPlaying={isPlaying}
            currentPosition={currentPosition}
            onPlayPause={onPlayPause || (() => {})}
            isOwnMessage={isOwnMessage}
          />
        ) : (
          <Text
            accessibilityActions={onReply ? REPLY_ACTION : undefined}
            onAccessibilityAction={
              onReply
                ? event => {
                    if (event.nativeEvent.actionName === 'reply') onReply();
                  }
                : undefined
            }
            style={[
              styles.messageText,
              isOwnMessage
                ? {color: theme.colors.onPrimary}
                : {color: theme.colors.onSurface},
            ]}>
            {message.content || '[Message failed to load]'}
          </Text>
        )}

        {/* Timestamp and Read Status */}
        {showTimestamp && (
          <View style={styles.metaContainer}>
            <Text
              variant="labelSmall"
              style={[
                styles.timestamp,
                isOwnMessage
                  ? {color: theme.colors.onPrimary, opacity: 0.7}
                  : {color: theme.colors.onSurfaceVariant, opacity: 0.6},
              ]}>
              {formatTime(message.createdAt)}
            </Text>
            {isOwnMessage && (
              <Text
                style={[
                  styles.readStatus,
                  {color: theme.colors.onPrimary, opacity: 0.7},
                ]}>
                {message.isRead ? '✓✓' : '✓'}
              </Text>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    marginVertical: 4,
    marginHorizontal: 12,
  },
  ownMessageContainer: {
    justifyContent: 'flex-end',
  },
  otherMessageContainer: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '78%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
  },
  ownBubble: {
    borderTopRightRadius: 4,
  },
  otherBubble: {
    borderTopLeftRadius: 4,
    borderWidth: 1,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 20,
  },
  // Drawn outside the bubble, so showing it moves nothing.
  ring: {
    position: 'absolute',
    top: -4,
    left: -4,
    right: -4,
    bottom: -4,
    borderWidth: 2,
    borderRadius: 20,
  },
  quote: {
    alignSelf: 'stretch',
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    gap: 2,
  },
  quoteTint: {
    borderRadius: 10,
  },
  quoteTintLight: {
    opacity: 0.18,
  },
  quoteTintDark: {
    opacity: 0.14,
  },
  quoteName: {
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  quoteLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quoteText: {
    flexShrink: 1,
    fontSize: 13.5,
    lineHeight: 18,
  },
  metaContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 4,
  },
  timestamp: {
    fontSize: 11,
  },
  readStatus: {
    fontSize: 12,
    fontWeight: '600',
  },
});

export default MessageBubble;
