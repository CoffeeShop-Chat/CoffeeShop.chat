import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, FlatList, Platform, RefreshControl, StyleSheet, View} from 'react-native';
import {Appbar, Text, Card, Chip, Button, ActivityIndicator, Icon, IconButton, Menu} from 'react-native-paper';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {useNavigation} from '@react-navigation/native';
import {friendsApi, type FriendUser} from '@services/friendsApi';
import {refreshFriendState} from '@services/friendState';
import {BadgeChip} from '@components/BadgeChip';
import {RemoveFriendDialog} from '@components/RemoveFriendDialog';
import {removedFriend} from '@utils/removeFriendCopy';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {chatInChatsTab} from '@navigation/chatRoute';
import AvatarTile from '@components/AvatarTile';
import {starsFromStored} from '@utils/ratingDisplay';

const FRIENDS_CAP = 500;
/** How long the line about a removed friend stays. */
const NOTE_MS = 6000;

/** Read-only star summary from averageRating/ratingCount. No presence/location. */
function RatingSummary({user}: {user: FriendUser}) {
  const theme = useAppTheme();
  if (!user.ratingCount) {
    return (
      <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
        No ratings yet
      </Text>
    );
  }
  const average = starsFromStored(user.averageRating);
  const rounded = Math.round(average);
  const stars =
    '★'.repeat(Math.max(0, Math.min(5, rounded))) +
    '☆'.repeat(Math.max(0, 5 - Math.min(5, rounded)));
  return (
    <Text variant="bodySmall" style={{color: theme.colors.warnText}}>
      {stars} {average.toFixed(1)} ({user.ratingCount})
    </Text>
  );
}

/** Coarse "city, country" text only — never distance. */
function locationText(user: FriendUser): string | null {
  const parts = [user.city, user.country].filter(Boolean) as string[];
  return parts.length ? parts.join(', ') : null;
}

function FriendRowBase({
  user,
  actions,
  corner,
}: {
  user: FriendUser;
  actions: React.ReactNode;
  /** Top right of the card, away from the actions. */
  corner?: React.ReactNode;
}) {
  const theme = useAppTheme();
  const place = locationText(user);
  return (
    <Card
      style={[styles.card, {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline}]}
      mode="outlined">
      <Card.Content style={styles.content}>
        <View style={styles.header}>
          <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
            <AvatarTile name={user.username} avatarUrl={user.avatarUrl} size={56} radius={16} isBot={false} />
          </View>
          <View style={styles.userInfo}>
            <View style={[styles.nameRow, !!corner && styles.nameBesideCorner]}>
              <Text variant="headlineMedium" numberOfLines={1} style={[styles.username, {color: theme.colors.onSurface}]}>
                {user.username}
              </Text>
              {user.isPro && (
                <View style={[styles.proChip, {borderColor: theme.colors.primary}]}>
                  <Text variant="labelSmall" style={[styles.proText, {color: theme.colors.cremaText}]}>
                    PRO
                  </Text>
                </View>
              )}
            </View>
            {/* On its own line, as on the Discover card: a long name, PRO and a
                badge do not fit beside each other. */}
            {!!user.primaryBadge && (
              <View style={styles.badgeRow}>
                <BadgeChip interest={user.primaryBadge} badgeCount={user.badgeCount} />
              </View>
            )}
            <RatingSummary user={user} />
            {place && (
              <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
                {place}
              </Text>
            )}
          </View>
        </View>

        {user.interests && user.interests.length > 0 && (
          <View style={styles.interests}>
            {user.interests.slice(0, 4).map(interest => (
              <Chip
                key={interest}
                mode="outlined"
                compact
                style={[styles.interestChip, {borderColor: theme.colors.outline}]}
                textStyle={[styles.interestText, {color: theme.colors.onSurface}]}>
                {interest}
              </Chip>
            ))}
            {user.interests.length > 4 && (
              <Chip
                mode="outlined"
                compact
                style={[styles.interestChip, {borderColor: theme.colors.outline}]}
                textStyle={[styles.interestText, {color: theme.colors.onSurface}]}>
                +{user.interests.length - 4}
              </Chip>
            )}
          </View>
        )}

        <View style={styles.actions}>{actions}</View>
        {corner && <View style={styles.corner}>{corner}</View>}
      </Card.Content>
    </Card>
  );
}

/** The three dots on a friend's card. */
function FriendMenu({user, onRemove}: {user: FriendUser; onRemove: () => void}) {
  const theme = useAppTheme();
  const [open, setOpen] = useState(false);
  return (
    <Menu
      visible={open}
      onDismiss={() => setOpen(false)}
      anchorPosition="bottom"
      contentStyle={[
        styles.menu,
        {backgroundColor: theme.colors.elevation.level3, borderColor: theme.colors.outline},
      ]}
      anchor={
        <IconButton
          icon="dots-vertical"
          size={24}
          iconColor={theme.colors.onSurfaceVariant}
          containerColor={open ? theme.colors.surfaceVariant : undefined}
          accessibilityLabel={`More options for ${user.username}`}
          hitSlop={4}
          style={styles.more}
          onPress={() => setOpen(true)}
        />
      }>
      <Menu.Item
        leadingIcon="account-minus-outline"
        title="Remove friend"
        // Without it a screen reader starts with the icon's character.
        accessibilityLabel="Remove friend"
        titleStyle={{color: theme.colors.onSurface}}
        onPress={() => {
          setOpen(false);
          onRemove();
        }}
      />
    </Menu>
  );
}

export function FriendsScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'friends' | 'requests'>('friends');

  const [removing, setRemoving] = useState<{id: string; username: string} | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const list = useRef<FlatList<FriendUser>>(null);
  useEffect(() => {
    if (!note) return;
    // The line stands at the top of the list.
    list.current?.scrollToOffset({offset: 0, animated: true});
    // Android reads the live region out by itself.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(note);
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const friendsQuery = useQuery({
    queryKey: ['friends'],
    queryFn: () => friendsApi.list(),
  });
  const requestsQuery = useQuery({
    queryKey: ['friend-requests'],
    queryFn: () => friendsApi.requests(),
  });

  const friends = friendsQuery.data?.friends ?? [];
  const requests = requestsQuery.data?.requests ?? [];

  // The person's card in Discover shows the same state.
  const refresh = (_result: unknown, userId: string) => refreshFriendState(queryClient, userId);

  const acceptMutation = useMutation({
    mutationFn: (userId: string) => friendsApi.accept(userId),
    onSuccess: refresh,
  });
  const declineMutation = useMutation({
    mutationFn: (userId: string) => friendsApi.decline(userId),
    onSuccess: refresh,
  });

  const handleMessage = (user: FriendUser) => {
    // Cross-tab navigation into the Chats stack, mirroring ActiveUsersScreen.
    // @ts-ignore - navigation types
    navigation.navigate('Chats', chatInChatsTab(user.id, user.username));
  };

  const renderFriend = ({item}: {item: FriendUser}) => (
    <FriendRowBase
      user={item}
      corner={<FriendMenu user={item} onRemove={() => setRemoving({id: item.id, username: item.username})} />}
      actions={
        <Button
          mode="contained-tonal"
          icon="chat"
          contentStyle={styles.actionContent}
          theme={{
            colors: {
              secondaryContainer: theme.colors.primaryContainer,
              onSecondaryContainer: theme.colors.onPrimaryContainer,
            },
          }}
          onPress={() => handleMessage(item)}>
          Message
        </Button>
      }
    />
  );

  const renderRequest = ({item}: {item: FriendUser}) => (
    <FriendRowBase
      user={item}
      actions={
        <View style={styles.requestActions}>
          <Button
            mode="contained"
            contentStyle={styles.actionContent}
            loading={acceptMutation.isPending}
            disabled={acceptMutation.isPending || declineMutation.isPending}
            onPress={() => acceptMutation.mutate(item.id)}>
            Accept
          </Button>
          <Button
            mode="outlined"
            textColor={theme.colors.onSurfaceVariant}
            style={{borderColor: theme.colors.outline}}
            contentStyle={styles.actionContent}
            disabled={acceptMutation.isPending || declineMutation.isPending}
            onPress={() => declineMutation.mutate(item.id)}>
            Decline
          </Button>
        </View>
      }
    />
  );

  const isFriendsTab = tab === 'friends';
  const activeQuery = isFriendsTab ? friendsQuery : requestsQuery;

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      <Appbar.Header>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <Appbar.Content title="Friends" />
      </Appbar.Header>

      <View style={styles.subheader}>
        <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
          mutual · no location or presence shared
        </Text>
      </View>

      <View style={styles.toggle}>
        <Chip
          mode={isFriendsTab ? 'flat' : 'outlined'}
          selected={isFriendsTab}
          showSelectedCheck={false}
          onPress={() => setTab('friends')}
          style={[
            styles.tabChip,
            {
              borderColor: isFriendsTab ? theme.colors.primary : theme.colors.outline,
              backgroundColor: isFriendsTab ? theme.colors.primaryContainer : 'transparent',
            },
          ]}
          textStyle={{color: isFriendsTab ? theme.colors.primary : theme.colors.onSurfaceVariant}}>
          Friends ({friends.length})
        </Chip>
        <Chip
          mode={!isFriendsTab ? 'flat' : 'outlined'}
          selected={!isFriendsTab}
          showSelectedCheck={false}
          onPress={() => setTab('requests')}
          style={[
            styles.tabChip,
            {
              borderColor: !isFriendsTab ? theme.colors.primary : theme.colors.outline,
              backgroundColor: !isFriendsTab ? theme.colors.primaryContainer : 'transparent',
            },
          ]}
          textStyle={{color: !isFriendsTab ? theme.colors.primary : theme.colors.onSurfaceVariant}}>
          Requests ({requests.length})
        </Chip>
      </View>

      {activeQuery.isLoading && activeQuery.data === undefined ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
        </View>
      ) : isFriendsTab ? (
        <FlatList
          ref={list}
          data={friends}
          keyExtractor={item => item.id}
          ListHeaderComponent={
            note ? (
              <View
                testID="friend-removed-note"
                accessibilityLiveRegion="polite"
                style={[styles.note, {borderColor: theme.colors.outline}]}>
                <Icon source="check" size={18} color={theme.colors.success} />
                <Text variant="bodySmall" style={[styles.noteText, {color: theme.colors.onSurface}]}>
                  {note}
                </Text>
              </View>
            ) : null
          }
          renderItem={renderFriend}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <EmptyState message="No friends yet — add people you meet." />
          }
          ListFooterComponent={
            friends.length > 0 ? (
              <Text variant="labelSmall" style={[styles.footer, {color: theme.colors.onSurfaceVariant}]}>
                {friends.length} of {FRIENDS_CAP} · friends cap
              </Text>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={friendsQuery.isLoading}
              onRefresh={friendsQuery.refetch}
              colors={[theme.colors.primary]}
            />
          }
        />
      ) : (
        <FlatList
          data={requests}
          keyExtractor={item => item.id}
          renderItem={renderRequest}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={<EmptyState message="No pending requests." />}
          refreshControl={
            <RefreshControl
              refreshing={requestsQuery.isLoading}
              onRefresh={requestsQuery.refetch}
              colors={[theme.colors.primary]}
            />
          }
        />
      )}
      {removing && (
        <RemoveFriendDialog
          userId={removing.id}
          username={removing.username}
          onDismiss={() => setRemoving(null)}
          onRemoved={() => setNote(removedFriend(removing.username))}
        />
      )}
    </View>
  );
}

function EmptyState({message}: {message: string}) {
  const theme = useAppTheme();
  return (
    <View style={[styles.emptyState, {borderColor: theme.colors.outline}]}>
      <Text variant="bodyMedium" style={[styles.emptySubtitle, {color: theme.colors.onSurfaceVariant}]}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  subheader: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  toggle: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  tabChip: {
    borderRadius: 20,
    minHeight: 48,
    justifyContent: 'center',
  },
  listContent: {
    paddingVertical: 8,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    marginHorizontal: 16,
    marginVertical: 6,
    borderRadius: 18,
  },
  content: {
    gap: 12,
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
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nameBesideCorner: {
    paddingRight: 36,
  },
  badgeRow: {
    flexDirection: 'row',
  },
  corner: {
    position: 'absolute',
    top: 2,
    right: 2,
  },
  // 40 with 4 around it: 48 to tap.
  more: {
    margin: 4,
    width: 40,
    height: 40,
  },
  menu: {
    borderRadius: 12,
    borderWidth: 1,
  },
  note: {
    marginHorizontal: 16,
    marginVertical: 6,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    gap: 8,
  },
  noteText: {
    flexShrink: 1,
    lineHeight: 18,
  },
  username: {
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 20,
  },
  proChip: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  proText: {
    fontSize: 8.5,
    lineHeight: 12,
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
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  actionContent: {
    minHeight: 44,
  },
  requestActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footer: {
    textAlign: 'center',
    paddingVertical: 16,
  },
  emptyState: {
    marginHorizontal: 24,
    marginTop: 24,
    paddingVertical: 48,
    paddingHorizontal: 24,
    borderRadius: 18,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
  },
  emptySubtitle: {
    textAlign: 'center',
  },
});

export default FriendsScreen;
