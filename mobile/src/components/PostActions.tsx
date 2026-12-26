import React from 'react';
import {View, StyleSheet} from 'react-native';
import {IconButton, Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface PostActionsProps {
  likeCount: number;
  commentCount: number;
  isLiked: boolean;
  onLike: () => void;
  onComment: () => void;
  onReport: () => void;
  onDelete?: () => void;
  canDelete?: boolean;
  disabled?: boolean;
}

export function PostActions({
  likeCount,
  commentCount,
  isLiked,
  onLike,
  onComment,
  onReport,
  onDelete,
  canDelete = false,
  disabled = false,
}: PostActionsProps) {
  // Café Quotidien, not Paper's stock theme: every colour on this row comes from
  // a role. The count labels used to be a hardcoded grey hex — never seen until
  // this branch made the counts non-zero, and wrong in dark mode when it was.
  const theme = useAppTheme();
  // Counts are mono (labelSmall = JetBrains Mono) but stay *numeric* children so
  // the behaviour tests can read them off the row.
  const countStyle = [styles.count, {color: theme.colors.onSurfaceVariant}];

  return (
    <View style={[styles.container, {borderTopColor: theme.colors.outline}]}>
      {/* Like Button — heart carries the primary accent when active */}
      <View style={styles.action}>
        <IconButton
          icon={isLiked ? 'heart' : 'heart-outline'}
          size={20}
          iconColor={isLiked ? theme.colors.primary : theme.colors.onSurfaceVariant}
          onPress={onLike}
          disabled={disabled}
          style={styles.iconButton}
        />
        {likeCount > 0 && (
          <Text variant="labelSmall" style={countStyle}>
            {likeCount}
          </Text>
        )}
      </View>

      {/* Comment Button */}
      <View style={styles.action}>
        <IconButton
          icon="comment-outline"
          size={20}
          iconColor={theme.colors.onSurfaceVariant}
          onPress={onComment}
          disabled={disabled}
          style={styles.iconButton}
        />
        {commentCount > 0 && (
          <Text variant="labelSmall" style={countStyle}>
            {commentCount}
          </Text>
        )}
      </View>

      {/* Spacer */}
      <View style={styles.spacer} />

      {/* Delete Button (only if user owns post) */}
      {canDelete && onDelete && (
        <IconButton
          icon="delete-outline"
          size={20}
          iconColor={theme.colors.error}
          onPress={onDelete}
          disabled={disabled}
          style={styles.iconButton}
        />
      )}

      {/* Report Button — not on your own post: the server refuses it and the
          website never offered it. `canDelete` is how this row knows the post
          is yours. */}
      {!canDelete && (
        <IconButton
          icon="flag-outline"
          size={20}
          iconColor={theme.colors.onSurfaceVariant}
          onPress={onReport}
          disabled={disabled}
          style={styles.iconButton}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconButton: {
    margin: 0,
  },
  count: {
    fontSize: 12,
  },
  spacer: {
    flex: 1,
  },
});

export default PostActions;
