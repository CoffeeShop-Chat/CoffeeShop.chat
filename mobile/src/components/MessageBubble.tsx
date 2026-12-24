import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Text} from 'react-native-paper';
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
}

export function MessageBubble({
  message,
  isOwnMessage,
  showTimestamp = true,
  isPlaying = false,
  currentPosition = 0,
  onPlayPause,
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
