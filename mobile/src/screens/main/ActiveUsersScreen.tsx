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
  FAB,
  Text,
  ActivityIndicator,
  Appbar,
} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import type {UserWithInterests} from '@shared/schema';
import apiClient from '@services/apiClient';
import {UserReportDialog} from '@components/UserReportDialog';
import {UserCard} from '@components/UserCard';
import {UserActionsMenu} from '@components/UserActionsMenu';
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
import {opensChatDirectly} from '@components/userActionsDialog';

interface ActiveUsersResponse {
  users: UserWithInterests[];
}

export function ActiveUsersScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const [reportOpen, setReportOpen] = useState(false);

  // State
  const [selectedUser, setSelectedUser] = useState<UserWithInterests | null>(
    null,
  );
  const [actionsMenuVisible, setActionsMenuVisible] = useState(false);
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);
  const [filters, setFilters] = useState<FilterOptions>({
    maxDistance: 50,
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
    error,
    refetch,
  } = useQuery({
    queryKey: ['activeUsers', filters],
    queryFn: async () => {
      // Build query params
      const params = new URLSearchParams();
      if (filters.maxDistance) {
        params.append('maxDistance', filters.maxDistance.toString());
      }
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

      const queryString = params.toString();
      const url = `/api/users/active${queryString ? `?${queryString}` : ''}`;

      return await apiClient.get<ActiveUsersResponse>(url);
    },
    staleTime: 30000, // 30 seconds
  });

  // Mutations for user actions
  const ignoreMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiClient.post(`/api/users/${userId}/ignore`);
    },
    onSuccess: () => {
      for (const key of ['activeUsers', 'ignoredUsers', 'conversations', 'posts', 'friends', 'friend-requests', 'friend-status']) {
        queryClient.invalidateQueries({queryKey: [key]});
      }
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
      navigation.navigate('Duels', {
        screen: 'Duel',
        params: {duelId: duel.id},
      });
    } catch (err: any) {
      Alert.alert(
        'Error',
        err?.message || 'Failed to start a duel. Please try again.',
      );
    }
  };

  const handleRate = () => {
    if (!selectedUser) return;
    setActionsMenuVisible(false);
    // Show rating dialog
    Alert.prompt(
      'Rate User',
      `Rate ${selectedUser.username} (1-5 stars)`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Submit',
          onPress: (rating?: string) => {
            const ratingNum = parseInt(rating || '0', 10);
            if (ratingNum >= 1 && ratingNum <= 5) {
              // TODO: Call rating API
              Alert.alert('Success', 'Rating submitted');
            } else {
              Alert.alert('Error', 'Please enter a rating between 1 and 5');
            }
          },
        },
      ],
      'plain-text',
      '',
      'number-pad',
    );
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
      maxDistance: newFilters.maxDistance,
      interests: newFilters.interests,
      ageRange: newFilters.minAge || newFilters.maxAge
        ? {min: newFilters.minAge || 0, max: newFilters.maxAge || 100}
        : undefined,
      gender: newFilters.gender,
    });
    setFilters(newFilters);
  };

  // Render empty state
  const renderEmptyState = () => {
    if (isLoading) return null;

    return (
      <View style={styles.emptyState}>
        <Text variant="headlineSmall" style={styles.emptyTitle}>
          No Active Users Found
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.emptySubtitle, {color: theme.colors.onSurfaceVariant}]}>
          Try adjusting your filters or check back later
        </Text>
      </View>
    );
  };

  // Render error state
  if (isError) {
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

  const users = activeUsersData?.users || [];

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header elevated>
        <Appbar.Content title="Discover People" />
      </Appbar.Header>

      {/* Email Verification Banner */}
      <EmailVerificationBanner />

      {/* Filters — right-aligned stamp above the list */}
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

      {/* User List */}
      <FlatList
        data={users}
        keyExtractor={item => item.id}
        renderItem={({item}) => (
          <UserCard
            user={item}
            onPress={() => handleUserPress(item)}
            onActionsPress={() => handleUserPress(item)}
            showAddFriend
          />
        )}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={renderEmptyState}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={refetch}
            colors={[theme.colors.primary]}
          />
        }
      />

      {/* Loading Indicator */}
      {isLoading && users.length === 0 && (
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
      {/* User Actions Menu */}
      {selectedUser && (
        <UserActionsMenu
          visible={actionsMenuVisible}
          username={selectedUser.username}
          userId={selectedUser.id}
          onDismiss={() => setActionsMenuVisible(false)}
          onMessage={handleMessage}
          onChallenge={handleChallenge}
          onRate={handleRate}
          onReport={handleReport}
          onIgnore={handleIgnore}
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
    paddingTop: 12,
    paddingBottom: 4,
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
  emptyState: {
    padding: 48,
    alignItems: 'center',
  },
  emptyTitle: {
    fontWeight: 'bold',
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
