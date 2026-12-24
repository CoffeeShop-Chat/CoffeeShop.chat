import React from 'react';
import {View, StyleSheet, TouchableOpacity} from 'react-native';
import {Text} from 'react-native-paper';
import type {User} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import AvatarTile from './AvatarTile';
import {isBot} from '@utils/botUtils';

// Comment interface (extend if backend has different structure)
export interface Comment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  createdAt: Date;
  author?: User;
}

interface CommentBubbleProps {
  comment: Comment;
  onAuthorPress?: () => void;
  onLongPress?: () => void;
  canDelete?: boolean;
}

export function CommentBubble({comment, onAuthorPress, onLongPress, canDelete}: CommentBubbleProps) {
  const theme = useAppTheme();
  // Format timestamp
  const formatTime = (date: Date | null) => {
    if (!date) return '';
    const commentDate = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - commentDate.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d`;

    return commentDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <TouchableOpacity
      style={styles.container}
      onLongPress={canDelete ? onLongPress : undefined}
      activeOpacity={canDelete ? 0.7 : 1}
      delayLongPress={500}>
      {/* Avatar (stamp-framed) */}
      <TouchableOpacity onPress={onAuthorPress} activeOpacity={0.7}>
        <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
          <AvatarTile
            name={comment.author?.username ?? ''}
            avatarUrl={comment.author?.avatarUrl}
            size={32}
            radius={10}
            isBot={isBot(comment.author?.username)}
          />
        </View>
      </TouchableOpacity>

      {/* Comment Content — name + time header, text inline underneath */}
      <View style={styles.bubble}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            onPress={onAuthorPress}
            activeOpacity={0.7}
            style={styles.nameWrap}>
            <Text
              variant="headlineMedium"
              style={[styles.username, {color: theme.colors.onSurface}]}
              numberOfLines={1}>
              {comment.author?.username || 'Unknown User'}
            </Text>
          </TouchableOpacity>
          <Text
            variant="labelSmall"
            style={[styles.timestamp, {color: theme.colors.onSurfaceVariant}]}>
            {formatTime(comment.createdAt)}
          </Text>
        </View>
        <Text
          variant="bodyMedium"
          style={[styles.content, {color: theme.colors.onSurface}]}>
          {comment.content}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  avatarFrame: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  bubble: {
    flex: 1,
    gap: 3,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nameWrap: {
    flexShrink: 1,
  },
  username: {
    fontSize: 14,
    lineHeight: 18,
  },
  content: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  timestamp: {
    fontSize: 9.5,
  },
});

export default CommentBubble;
