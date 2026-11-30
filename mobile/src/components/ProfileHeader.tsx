import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Text, IconButton} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {UserWithInterests} from '@shared/schema';
import AvatarTile from './AvatarTile';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface ProfileHeaderProps {
  user: UserWithInterests;
  isOwnProfile?: boolean;
  onEditPress?: () => void;
  onSettingsPress?: () => void;
}

export function ProfileHeader({
  user,
  isOwnProfile = false,
  onEditPress,
  onSettingsPress,
}: ProfileHeaderProps) {
  const theme = useAppTheme();

  // Format join date
  const formatJoinDate = (date: Date | null) => {
    if (!date) return 'Recently joined';
    const joinDate = new Date(date);
    return `Joined ${joinDate.toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
    })}`;
  };

  // Calculate stats
  const rating = user.averageRating || 0;
  const ratingCount = user.ratingCount || 0;
  const postCount: number = 0; // TODO: Get from user stats
  const starRating = rating ? (rating / 20).toFixed(1) : '0.0'; // Convert 0-100 to 0-5

  return (
    <View style={styles.container}>
      {/* Header Actions */}
      {isOwnProfile && (
        <View style={styles.actions}>
          {onSettingsPress && (
            <IconButton
              icon="cog"
              size={24}
              onPress={onSettingsPress}
              style={styles.actionButton}
            />
          )}
        </View>
      )}

      {/* Identity plate */}
      <View
        style={[
          styles.plate,
          {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline},
        ]}>
        {/* Avatar */}
        <View style={styles.avatarContainer}>
          <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
            <AvatarTile name={user.username} avatarUrl={user.avatarUrl} size={120} radius={24} isBot={false} />
          </View>
          {isOwnProfile && onEditPress && (
            <IconButton
              icon="pencil"
              size={20}
              iconColor={theme.colors.onPrimary}
              containerColor={theme.colors.primary}
              onPress={onEditPress}
              style={styles.editButton}
            />
          )}
        </View>

        {/* Username */}
        <Text variant="headlineMedium" style={[styles.username, {color: theme.colors.onSurface}]}>
          {user.username}
        </Text>

        {/* "EST." plate — the existing join date, rendered as a mono stamp line */}
        <Text
          variant="labelSmall"
          style={[styles.estPlate, {color: theme.colors.cremaText}]}>
          {formatJoinDate(user.createdAt).toUpperCase()}
        </Text>

        {/* Stats Row */}
        <View style={styles.statsRow}>
          {/* Rating */}
          <View style={styles.stat}>
            <View style={styles.statValue}>
              <Text variant="titleLarge" style={[styles.statNumber, {color: theme.colors.onSurface}]}>
                {starRating}
              </Text>
              <Icon name="star" size={14} color={theme.colors.warn} />
            </View>
            <Text variant="labelSmall" style={[styles.statLabel, {color: theme.colors.onSurfaceVariant}]}>
              {ratingCount} {ratingCount === 1 ? 'rating' : 'ratings'}
            </Text>
          </View>

          {/* Divider */}
          <View style={[styles.divider, {backgroundColor: theme.colors.outline}]} />

          {/* Posts */}
          <View style={styles.stat}>
            <Text variant="titleLarge" style={[styles.statNumber, {color: theme.colors.onSurface}]}>
              {postCount}
            </Text>
            <Text variant="labelSmall" style={[styles.statLabel, {color: theme.colors.onSurfaceVariant}]}>
              {postCount === 1 ? 'post' : 'posts'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: 8,
  },
  actions: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    zIndex: 1,
  },
  actionButton: {
    margin: 0,
  },
  plate: {
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 8,
    paddingVertical: 24,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  avatarContainer: {
    position: 'relative',
    marginBottom: 14,
  },
  avatarFrame: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
  },
  editButton: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    margin: 0,
  },
  username: {
    fontSize: 28,
    lineHeight: 34,
    textAlign: 'center',
  },
  estPlate: {
    marginTop: 6,
    marginBottom: 16,
    letterSpacing: 1.4,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 24,
    paddingHorizontal: 16,
  },
  stat: {
    alignItems: 'center',
    gap: 4,
  },
  statValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statNumber: {
    fontWeight: '700',
  },
  statLabel: {
    fontSize: 10,
  },
  divider: {
    width: 1,
    height: 40,
  },
});

export default ProfileHeader;
