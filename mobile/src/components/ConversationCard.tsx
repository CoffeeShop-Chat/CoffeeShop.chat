import React from 'react';
import {View, StyleSheet, TouchableOpacity} from 'react-native';
import {Text, Badge, Icon} from 'react-native-paper';
import type {Conversation} from '@shared/schema';
import {isBot} from '@utils/botUtils';
import AvatarTile from './AvatarTile';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface ConversationCardProps {
  conversation: Conversation;
  onPress: () => void;
  onLongPress?: () => void;
}

export function ConversationCard({
  conversation,
  onPress,
  onLongPress,
}: ConversationCardProps) {
  const theme = useAppTheme();
  const {otherUser, lastMessage, unreadCount} = conversation;

  // Calculate if user is online (active in last 5 minutes)
  const isOnline = otherUser.lastActive
    ? new Date().getTime() - new Date(otherUser.lastActive).getTime() <
      5 * 60 * 1000
    : false;

  // Format timestamp
  const formatTime = (date: Date | null) => {
    if (!date) return '';
    const messageDate = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - messageDate.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d`;

    // Show date if older than 7 days
    return messageDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  };

  // Truncate message preview
  const truncateMessage = (text: string, maxLength: number = 50) => {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength).trim() + '...';
  };

  const showBot = isBot(otherUser.username);

  return (
    <TouchableOpacity
      onPress={onPress}
      onLongPress={onLongPress}
      activeOpacity={0.7}
      style={styles.row}>
      <View style={styles.avatarContainer}>
        <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
          <AvatarTile name={otherUser.username} avatarUrl={otherUser.avatarUrl} size={48} radius={14} isBot={showBot} />
        </View>
        {isOnline && (
          <View
            style={[
              styles.onlineDot,
              {
                backgroundColor: theme.colors.success,
                borderColor: theme.colors.surface,
              },
            ]}
          />
        )}
      </View>

      <View style={styles.messageContainer}>
        <View style={styles.header}>
          <View style={styles.usernameContainer}>
            <Text
              variant="headlineMedium"
              style={[
                styles.username,
                {color: theme.colors.onSurface},
                unreadCount > 0 && styles.unreadUsername,
              ]}
              numberOfLines={1}>
              {otherUser.username}
            </Text>
            {showBot && (
              <View style={[styles.botChip, {borderColor: theme.colors.primary}]}>
                <Text
                  variant="labelSmall"
                  style={[styles.botChipText, {color: theme.colors.primary}]}>
                  BOT
                </Text>
              </View>
            )}
            {conversation.isFavorite && (
              <Icon source="star" size={16} color={theme.colors.warn} />
            )}
          </View>
          <Text
            variant="labelSmall"
            style={[styles.timestamp, {color: theme.colors.onSurfaceVariant}]}>
            {formatTime(lastMessage.createdAt)}
          </Text>
        </View>

        <View style={styles.footer}>
          <Text
            variant="bodyMedium"
            style={[
              styles.lastMessage,
              {
                color:
                  unreadCount > 0
                    ? theme.colors.onSurface
                    : theme.colors.onSurfaceVariant,
              },
              unreadCount > 0 && styles.unreadMessage,
            ]}
            numberOfLines={1}>
            {truncateMessage(lastMessage.content)}
          </Text>
          {unreadCount > 0 && (
            <Badge
              size={20}
              style={[styles.badge, {backgroundColor: theme.colors.primary}]}>
              {unreadCount > 99 ? '99+' : unreadCount}
            </Badge>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  avatarContainer: {
    position: 'relative',
  },
  avatarFrame: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  onlineDot: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  messageContainer: {
    flex: 1,
    justifyContent: 'center',
    gap: 4,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  usernameContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  username: {
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 20,
  },
  unreadUsername: {
    fontWeight: '700',
  },
  botChip: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  botChipText: {
    fontSize: 8.5,
    lineHeight: 12,
  },
  timestamp: {
    fontSize: 9.5,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  lastMessage: {
    flex: 1,
  },
  unreadMessage: {
    fontWeight: '600',
  },
  badge: {
    minWidth: 18,
    fontSize: 11,
    fontWeight: '600',
  },
});

export default ConversationCard;
