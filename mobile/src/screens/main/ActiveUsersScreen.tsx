import React, {useState, useEffect} from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  RefreshControl,
  Alert,
  TouchableOpacity,
} from 'react-native';
import {
  Button,
  FAB,
  Text,
  ActivityIndicator,
  Appbar,
} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {useRetryAfterOffline} from '@/hooks/useRetryAfterOffline';
import {Eyebrow} from '@components/ui/Eyebrow';
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import type {UserWithInterests} from '@shared/schema';
import apiClient from '@services/apiClient';
import {refreshAfterIgnore} from '@services/afterIgnore';
import {UserReportDialog} from '@components/UserReportDialog';
import {UserCard} from '@components/UserCard';
import {UserActionsMenu} from '@components/UserActionsMenu';
import {RateUserDialog} from '@components/RateUserDialog';
import {RemoveFriendDialog} from '@components/RemoveFriendDialog';
import {friendStatusQuery} from '@services/friendsApi';
import {duelApi} from '@services/duelApi';
import {FilterSheet, type FilterOptions} from '@components/FilterSheet';
import {EmailVerificationBanner} from '@components/EmailVerificationBanner';
import {useNavigation} from '@react-navigation/native';
import {
  trackScreenView,
  trackDiscoveryAction,
  trackUserIgnored,
  trackUserReported,
  trackFilterApplied,
} from '@services/analytics';
import {chatInChatsTab} from '@navigation/chatRoute';
import {duelInDuelsTab} from '@navigation/duelRoute';
import {opensChatDirectly} from '@components/userActionsDialog';
import {discoveryRows, nextPage, type DiscoveryRow, type PeoplePage} from '@utils/discoveryList';

export function ActiveUsersScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const [reportOpen, setReportOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);

  // State
  const [selectedUser, setSelectedUser] = useState<UserWithInterests | null>(
    null,
  );
  const [actionsMenuVisible, setActionsMenuVisible] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  // The card has read this already; opening the sheet does not ask again.
  const friendState = useQuery({
    ...friendStatusQuery(selectedUser?.id ?? ''),
    enabled: actionsMenuVisible && !!selectedUser,
    staleTime: 30000,
  });
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);
  const [filters, setFilters] = useState<FilterOptions>({
    interests: [],
    minAge: undefined,
    maxAge: undefined,
    gender: undefined,
  });

  // Track screen view on mount
  useEffect(() => {
    trackScreenView({screen_name: 'ActiveUsers', screen_class: 'ActiveUsersScreen'});
  }, []);

  // Fetch active users
  const {
    data: activeUsersData,
    isLoading,
    isError,
    isFetching,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ['activeUsers', filters],
    queryFn: async ({pageParam}) => {
      // Build query params
      const params = new URLSearchParams();
      params.append('page', String(pageParam));
      if (filters.interests.length > 0) {
        params.append('interests', filters.interests.join(','));
      }
      if (filters.minAge) {
        params.append('minAge', filters.minAge.toString());
      }
      if (filters.maxAge) {
        params.append('maxAge', filters.maxAge.toString());
      }
      if (filters.gender) {
        params.append('gender', filters.gender);
      }

      return await apiClient.get<PeoplePage>(`/api/users/active?${params.toString()}`);
    },
    initialPageParam: 1,
    getNextPageParam: nextPage,
    staleTime: 30000, // 30 seconds
  });
  useRetryAfterOffline({
    failed: isError && !isFetchNextPageError,
    loading: isFetching && !isFetchingNextPage,
    refetch,
  });

  // Mutations for user actions
  const ignoreMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiClient.post(`/api/users/${userId}/ignore`);
    },
    onSuccess: (_result, userId) => {
      refreshAfterIgnore(queryClient, userId);
      Alert.alert('Success', 'User has been ignored');
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to ignore user');
    },
  });

  // Handlers
  const handleUserPress = (user: UserWithInterests) => {
    trackDiscoveryAction({
      user_id: user.id,
      match_percentage: user.matchPercentage,
      action: 'view',
    });
    // The two bots offer nothing but a message, so skip the dialog.
    if (opensChatDirectly(user.username)) {
      trackDiscoveryAction({
        user_id: user.id,
        match_percentage: user.matchPercentage,
        action: 'message',
      });
      const route = chatInChatsTab(user.id, user.username);
      // @ts-ignore - navigation types
      navigation.navigate('Chats', route);
      return;
    }
    setSelectedUser(user);
    setActionsMenuVisible(true);
  };

  const handleMessage = () => {
    if (!selectedUser) return;
    trackDiscoveryAction({
      user_id: selectedUser.id,
      match_percentage: selectedUser.matchPercentage,
      action: 'message',
    });
    setActionsMenuVisible(false);
    // Navigate to chat screen with selected user
    const route = chatInChatsTab(selectedUser.id, selectedUser.username);
    // @ts-ignore - navigation types
    navigation.navigate('Chats', route);
  };

  const handleChallenge = async () => {
    if (!selectedUser) return;
    const opponent = selectedUser;
    setActionsMenuVisible(false);
    try {
      const {duel} = await duelApi.create({
        opponentId: opponent.id,
        allowBot: false,
      });
      // Cross-tab navigation into the Duels stack, mirroring the Chat handler.
      // @ts-ignore - navigation types
      navigation.navigate('Duels', duelInDuelsTab(duel.id));
    } catch (err: any) {
      Alert.alert(
        'Error',
        err?.message || 'Failed to start a duel. Please try again.',
      );
    }
  };

  // The same rating dialog on Android and iPhone (this used to be an
  // iOS-only text prompt that never sent the rating).
  const handleRate = () => {
    if (!selectedUser) return;
    setActionsMenuVisible(false);
    setRateOpen(true);
  };

  const handleReport = () => {
    if (!selectedUser) return;
    trackDiscoveryAction({
      user_id: selectedUser.id,
      match_percentage: selectedUser.matchPercentage,
      action: 'report',
    });
    setActionsMenuVisible(false);
    setReportOpen(true);
  };

  const handleIgnore = () => {
    if (!selectedUser) return;
    trackDiscoveryAction({
      user_id: selectedUser.id,
      match_percentage: selectedUser.matchPercentage,
      action: 'ignore',
    });
    setActionsMenuVisible(false);
    Alert.alert(
      'Ignore User',
      `Are you sure you want to ignore ${selectedUser.username}? They will no longer appear in your discovery feed.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Ignore',
          style: 'destructive',
          onPress: () => {
            trackUserIgnored(selectedUser.id);
            ignoreMutation.mutate(selectedUser.id);
          },
        },
      ],
    );
  };

  const handleApplyFilters = (newFilters: FilterOptions) => {
    trackFilterApplied({
      interests: newFilters.interests,
      ageRange: newFilters.minAge || newFilters.maxAge
        ? {min: newFilters.minAge || 0, max: newFilters.maxAge || 100}
        : undefined,
      gender: newFilters.gender,
    });
    setFilters(newFilters);
  };

  const renderRow = ({item}: {item: DiscoveryRow}) => {
    switch (item.kind) {
      case 'person':
        return (
          <UserCard
            user={item.user}
            onPress={() => handleUserPress(item.user)}
            onActionsPress={() => handleUserPress(item.user)}
            showAddFriend
          />
        );
      case 'nobodyNear':
        return (
          <Text variant="bodyMedium" style={[styles.nobodyNear, {color: theme.colors.onSurfaceVariant}]}>
            No one nearby right now.
          </Text>
        );
      // The wording must not say that these people are here now, or when they were.
      case 'aroundHeading':
        return (
          <View style={styles.aroundHeading} accessibilityRole="header">
            <Eyebrow>also around</Eyebrow>
            <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
              People from near and far
            </Text>
          </View>
        );
      case 'empty':
        return (
          <View style={[styles.emptyState, {borderColor: theme.colors.outline}]}>
            <Text variant="headlineMedium" style={styles.emptyTitle}>
              Quiet in here.
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.emptySubtitle, {color: theme.colors.onSurfaceVariant}]}>
              {filters.interests.length > 0
                ? 'No one with these interests is around yet.'
                : 'No one else is around yet. Play a round with TriviaBot, or leave a post for whoever comes in next.'}
            </Text>
          </View>
        );
    }
  };

  const loadMoreFailed = isFetchNextPageError && !isFetchingNextPage;
  const renderLoadMore = () =>
    hasNextPage ? (
      <View style={styles.loadMore}>
        {loadMoreFailed && (
          <Text variant="bodyMedium" accessibilityLiveRegion="polite" style={styles.loadMoreError}>
            Couldn’t load more people.
          </Text>
        )}
        <Button
          mode="outlined"
          loading={isFetchingNextPage}
          disabled={isFetchingNextPage}
          onPress={() => fetchNextPage()}
          textColor={theme.colors.cremaText}
          style={[styles.loadMoreButton, {borderColor: theme.colors.outline}]}
          contentStyle={styles.loadMoreContent}>
          {isFetchingNextPage ? 'Loading…' : loadMoreFailed ? 'Try again' : 'Load more'}
        </Button>
      </View>
    ) : null;

  // Error state. A refresh or "Load more" that fails keeps the people already on screen.
  if (isError && !activeUsersData) {
    return (
      <View
        style={[styles.centerContainer, {backgroundColor: theme.colors.background}]}>
        <Text
          variant="headlineSmall"
          style={[styles.errorTitle, {color: theme.colors.error}]}>
          Error Loading Users
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.errorSubtitle, {color: theme.colors.onSurfaceVariant}]}>
          {error?.message || 'Something went wrong'}
        </Text>
        <FAB
          icon="refresh"
          label="Retry"
          onPress={() => refetch()}
          style={styles.retryButton}
        />
      </View>
    );
  }

  const rows = activeUsersData ? discoveryRows(activeUsersData.pages) : [];

  // Scrolls with the list: fixed above it, "people nearby" would also stand
  // over the people further down who are not.
  const listHeader = (
    <View style={styles.filterRow}>
      <Eyebrow>people nearby</Eyebrow>
      <TouchableOpacity
        onPress={() => setFilterSheetVisible(true)}
        hitSlop={{top: 10, bottom: 10, left: 10, right: 10}}
        style={[styles.filterStamp, {borderColor: theme.colors.outline}]}>
        <Text
          variant="labelSmall"
          style={[styles.filterStampText, {color: theme.colors.cremaText}]}>
          FILTERS
        </Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header elevated>
        <Appbar.Content title="Discover People" />
      </Appbar.Header>

      {/* Email Verification Banner */}
      <EmailVerificationBanner />

      {/* User List */}
      <FlatList
        data={rows}
        keyExtractor={item => item.key}
        renderItem={renderRow}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={listHeader}
        ListFooterComponent={renderLoadMore()}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={refetch}
            colors={[theme.colors.primary]}
          />
        }
      />

      {/* Loading Indicator */}
      {isLoading && rows.length === 0 && (
        <View
          style={[
            styles.loadingContainer,
            {backgroundColor: theme.colors.background},
          ]}>
          <ActivityIndicator size="large" />
          <Text
            variant="bodyMedium"
            style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
            Finding active users nearby...
          </Text>
        </View>
      )}

      {reportOpen && selectedUser && (
        <UserReportDialog
          key={selectedUser.id}
          userId={selectedUser.id}
          username={selectedUser.username}
          context="profile"
          onDismiss={() => setReportOpen(false)}
          onSubmitted={() => trackUserReported(selectedUser.id)}
        />
      )}
      {selectedUser && (
        <RateUserDialog
          visible={rateOpen}
          userId={selectedUser.id}
          username={selectedUser.username}
          onDismiss={() => setRateOpen(false)}
        />
      )}
      {/* User Actions Menu */}
      {selectedUser && (
        <UserActionsMenu
          visible={actionsMenuVisible}
          user={selectedUser}
          onDismiss={() => setActionsMenuVisible(false)}
          onMessage={handleMessage}
          onChallenge={handleChallenge}
          onRate={handleRate}
          onReport={handleReport}
          onIgnore={handleIgnore}
          onRemoveFriend={friendState.data?.status === 'friends' ? () => setRemoveOpen(true) : undefined}
        />
      )}
      {removeOpen && selectedUser && (
        <RemoveFriendDialog
          userId={selectedUser.id}
          username={selectedUser.username}
          onDismiss={() => setRemoveOpen(false)}
        />
      )}

      {/* Filter Sheet */}
      <FilterSheet
        visible={filterSheetVisible}
        onDismiss={() => setFilterSheetVisible(false)}
        currentFilters={filters}
        onApplyFilters={handleApplyFilters}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  filterStamp: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  filterStampText: {
    fontSize: 10,
  },
  listContent: {
    paddingVertical: 12,
    gap: 12,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
  },
  nobodyNear: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
  },
  aroundHeading: {
    gap: 4,
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 4,
  },
  loadMore: {
    gap: 8,
    paddingHorizontal: 16,
  },
  loadMoreButton: {
    borderRadius: 14,
  },
  loadMoreContent: {
    minHeight: 48,
  },
  loadMoreError: {
    textAlign: 'center',
  },
  emptyState: {
    marginHorizontal: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 18,
    paddingVertical: 32,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 24,
    lineHeight: 30,
    marginBottom: 8,
  },
  emptySubtitle: {
    textAlign: 'center',
  },
  errorTitle: {
    fontWeight: 'bold',
    marginBottom: 8,
  },
  errorSubtitle: {
    textAlign: 'center',
    marginBottom: 24,
  },
  retryButton: {
    marginTop: 16,
  },
});

export default ActiveUsersScreen;
