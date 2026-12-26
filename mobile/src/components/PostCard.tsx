import React from 'react';
import {View, StyleSheet, TouchableOpacity} from 'react-native';
import {Card, Text} from 'react-native-paper';
import type {PostWithAuthor} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import AvatarTile from './AvatarTile';
import {isBot} from '@utils/botUtils';

interface PostCardProps {
  post: PostWithAuthor;
  onPress?: () => void;
  onAuthorPress?: () => void;
  showActions?: boolean;
  actionsSlot?: React.ReactNode;
}

export function PostCard({
  post,
  onPress,
  onAuthorPress,
  showActions = true,
  actionsSlot,
}: PostCardProps) {
  const theme = useAppTheme();
  // Format timestamp
  const formatTime = (date: Date | null) => {
    if (!date) return '';
    const postDate = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - postDate.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;

    // Show date if older than 7 days
    return postDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  };

  // Format distance
  const formatDistance = (distance?: number) => {
    if (!distance) return null;
    if (distance < 1) return `${Math.round(distance * 1000)}m away`;
    if (distance < 10) return `${distance.toFixed(1)}km away`;
    return `${Math.round(distance)}km away`;
  };

  const distance = formatDistance(post.distance);
  // Time, and — for a local post — the existing distance string, joined into one
  // mono meta line (café stamp idiom). Distance data is reused as-is, never
  // recomputed.
  const meta = distance
    ? `${formatTime(post.createdAt)} · ${distance}`
    : formatTime(post.createdAt);

  return (
    <Card
      mode="outlined"
      style={[
        styles.card,
        {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline},
      ]}>
      <Card.Content style={styles.content}>
        {/* Header - Author Info */}
        <TouchableOpacity
          onPress={onAuthorPress}
          activeOpacity={0.7}
          style={styles.header}>
          <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
            <AvatarTile
              name={post.author.username}
              avatarUrl={post.author.avatarUrl}
              size={40}
              radius={12}
              isBot={isBot(post.author.username)}
            />
          </View>
          <View style={styles.authorInfo}>
            <Text
              variant="headlineMedium"
              style={[styles.username, {color: theme.colors.onSurface}]}>
              {post.author.username}
            </Text>
            <Text
              variant="labelSmall"
              style={[styles.meta, {color: theme.colors.onSurfaceVariant}]}>
              {meta}
            </Text>
          </View>
        </TouchableOpacity>

        {/* Post Content */}
        <TouchableOpacity
          onPress={onPress}
          activeOpacity={0.7}
          style={styles.contentContainer}>
          <Text
            variant="bodyMedium"
            style={[styles.postContent, {color: theme.colors.onSurface}]}>
            {post.content}
          </Text>
        </TouchableOpacity>

        {/* Actions Slot */}
        {showActions && actionsSlot ? <View>{actionsSlot}</View> : null}
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    borderRadius: 18,
  },
  content: {
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarFrame: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  authorInfo: {
    flex: 1,
    gap: 3,
  },
  username: {
    fontSize: 16,
    lineHeight: 20,
  },
  meta: {
    fontSize: 9.5,
  },
  contentContainer: {
    paddingVertical: 4,
  },
  postContent: {
    fontSize: 14.5,
    lineHeight: 21,
  },
});

export default PostCard;
