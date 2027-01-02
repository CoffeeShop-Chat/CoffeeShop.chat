import React from 'react';
import {View, StyleSheet, TouchableOpacity} from 'react-native';
import {Card, Text, Chip} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {UserWithInterests} from '@shared/schema';
import {MatchPercentage} from './MatchPercentage';
import {ClickableStarRating} from './ClickableStarRating';
import {useUser} from '@contexts/UserContext';
import {isBot} from '@utils/botUtils';
import {AddFriend} from './AddFriend';
import {BadgeChip} from './BadgeChip';
import AvatarTile from './AvatarTile';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {distanceLabel, saidFacts} from '@utils/personFacts';

interface UserCardProps {
  user: UserWithInterests;
  onPress?: () => void;
  onActionsPress?: () => void;
  /** Show the inline "Add friend" affordance (discovery only). */
  showAddFriend?: boolean;
}

export function UserCard({
  user,
  onPress,
  onActionsPress: _onActionsPress,
  showAddFriend = false,
}: UserCardProps) {
  const {user: currentUser} = useUser();
  const theme = useAppTheme();

  const distanceText = distanceLabel(user);

  // Calculate if user is online (active in last 5 minutes)
  const isOnline = user.lastActive
    ? new Date().getTime() - new Date(user.lastActive).getTime() < 5 * 60 * 1000
    : false;

  // Get demographic info
  const getDemographics = () => {
    // Only what the person chose to say; nothing at all when they said neither.
    return saidFacts(user).join(', ');
  };

  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.7}>
      <Card
        mode="outlined"
        style={[
          styles.card,
          {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline},
        ]}>
        <Card.Content style={styles.content}>
          {/* Identity Row */}
          <View style={styles.header}>
            {/* Stamp-framed avatar */}
            <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
              <AvatarTile name={user.username} avatarUrl={user.avatarUrl} size={56} radius={16} isBot={isBot(user.username)} />
            </View>

            {/* User Info */}
            <View style={styles.userInfo}>
              <View style={styles.nameRow}>
                <View style={styles.nameAndDot}>
                  <Text
                    variant="headlineMedium"
                    numberOfLines={1}
                    style={[styles.username, {color: theme.colors.onSurface}]}>
                    {user.username}
                  </Text>
                  {isOnline && (
                    <View
                      style={[styles.onlineDot, {backgroundColor: theme.colors.success}]}
                    />
                  )}
                </View>
                {!isBot(user.username) && (
                  <BadgeChip
                    interest={user.primaryBadge}
                    badgeCount={user.badgeCount}
                  />
                )}
              </View>
              {!isBot(user.username) && !!getDemographics() && (
                <Text
                  variant="bodySmall"
                  testID="user-card-demographics"
                  style={[styles.demographics, {color: theme.colors.onSurfaceVariant}]}>
                  {getDemographics()}
                </Text>
              )}
              {!isBot(user.username) && distanceText && (
                <View style={styles.distanceRow}>
                  <Icon
                    name="map-marker-outline"
                    size={12}
                    color={theme.colors.onSurfaceVariant}
                  />
                  <Text
                    variant="labelSmall"
                    style={[styles.distance, {color: theme.colors.onSurfaceVariant}]}>
                    {distanceText}
                  </Text>
                </View>
              )}
              {!isBot(user.username) && (
                <ClickableStarRating
                  userId={user.id}
                  currentUserId={currentUser?.id || ''}
                  showCount={true}
                  size="small"
                />
              )}
            </View>

            {/* Match Percentage */}
            {!isBot(user.username) && user.matchPercentage !== undefined && (
              <View style={styles.matchContainer}>
                <MatchPercentage
                  percentage={user.matchPercentage}
                  size="small"
                />
              </View>
            )}
          </View>

          {/* Bio */}
          {user.bio && (
            <Text
              variant="bodySmall"
              style={[styles.bio, {color: theme.colors.onSurfaceVariant}]}
              numberOfLines={2}>
              {user.bio}
            </Text>
          )}

          {/* Interests — defensively de-duplicated: server data should already be
              unique, but this guards against stale rows and avoids a React
              duplicate-key warning (and a doubled-looking chip list) either way. */}
          {/* Not for the two bots: they are given every interest so that they
              match everyone, so the list says nothing about them. */}
          {!isBot(user.username) && user.interests && user.interests.length > 0 && (() => {
            const uniqueInterests = Array.from(new Set(user.interests));
            return (
              <View style={styles.interests}>
                {uniqueInterests.slice(0, 4).map((interest: string) => (
                  <Chip
                    key={interest}
                    mode="outlined"
                    compact
                    style={[styles.interestChip, {borderColor: theme.colors.outline}]}
                    textStyle={[styles.interestText, {color: theme.colors.onSurface}]}>
                    {interest}
                  </Chip>
                ))}
                {uniqueInterests.length > 4 && (
                  <Chip
                    mode="outlined"
                    compact
                    style={[styles.interestChip, {borderColor: theme.colors.outline}]}
                    textStyle={[styles.interestText, {color: theme.colors.onSurface}]}>
                    +{uniqueInterests.length - 4}
                  </Chip>
                )}
              </View>
            );
          })()}

          {/* Actions Row — Add-friend affordance (discovery only, non-bot users) */}
          {showAddFriend && !isBot(user.username) && (
            <View style={[styles.actionsRow, {borderTopColor: theme.colors.outline}]}>
              <AddFriend userId={user.id} username={user.username} compact />
            </View>
          )}
        </Card.Content>
      </Card>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    borderRadius: 18,
  },
  content: {
    gap: 12,
    paddingVertical: 16,
  },
  header: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
  },
  avatarFrame: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  userInfo: {
    flex: 1,
    gap: 4,
  },
  // A badge that does not fit beside the name goes below it.
  nameRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 4,
  },
  nameAndDot: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: 8,
  },
  username: {
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 22,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  demographics: {},
  distanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  distance: {
    fontSize: 10,
  },
  matchContainer: {
    alignItems: 'flex-end',
  },
  bio: {
    lineHeight: 20,
  },
  interests: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  interestChip: {
    height: 28,
    backgroundColor: 'transparent',
  },
  interestText: {
    fontSize: 11,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
});

export default UserCard;
