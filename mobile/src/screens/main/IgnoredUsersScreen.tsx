import React from 'react';
import {View, StyleSheet, FlatList, RefreshControl, Alert} from 'react-native';
import {Appbar, ActivityIndicator, Text, Card, IconButton} from 'react-native-paper';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {useNavigation} from '@react-navigation/native';
import {useServer} from '@contexts/ServerContext';
import {useUser} from '@contexts/UserContext';
import apiClient from '@services/apiClient';
import {useAppTheme} from '@/theme/cafeQuotidien';
import AvatarTile from '@components/AvatarTile';

interface IgnoredUser {
  id: string;
  username: string;
  avatarUrl: string | null;
}

interface IgnoredUsersResponse {
  ignoredUsers?: IgnoredUser[];
  ignoredUserIds: string[];
}

export function IgnoredUsersScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const queryClient = useQueryClient();

  const {server} = useServer();
  const {user} = useUser();
  // Fetch ignored users
  const {
    data: ignoredUsersData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['ignoredUsers', server, user?.id],
    staleTime: 0,
    queryFn: async () => {
      return await apiClient.get<IgnoredUsersResponse>('/api/users/ignored');
    },
  });

  // Unignore user mutation
  const unignoreMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiClient.delete(`/api/users/${userId}/ignore`);
    },
    onSuccess: () => {
      for (const key of ['ignoredUsers', 'activeUsers', 'conversations', 'posts', 'friend-status']) {
        queryClient.invalidateQueries({queryKey: [key]});
      }
      Alert.alert('Stopped ignoring', 'You can see each other again.');
    },
    onError: (err: any) => {
      Alert.alert('Couldn’t stop ignoring', err.message || 'Please try again.');
    },
  });

  // Handle unignore
  const handleUnignore = (user: IgnoredUser) => {
    Alert.alert(
      `Stop ignoring ${user.username}?`,
      'You will see each other again. A friendship that ended stays ended until one of you sends a new request.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Stop ignoring',
          onPress: () => unignoreMutation.mutate(user.id),
        },
      ],
    );
  };

  // Render ignored user item
  const renderIgnoredUser = ({item}: {item: IgnoredUser}) => (
    <Card
      style={[styles.card, {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline}]}
      mode="outlined">
      <Card.Content style={styles.content}>
        <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
          <AvatarTile name={item.username} avatarUrl={item.avatarUrl} size={48} radius={14} isBot={false} />
        </View>
        <View style={styles.userInfo}>
          <Text variant="titleMedium" style={[styles.username, {color: theme.colors.onSurface}]}>
            {item.username}
          </Text>
          <Text variant="bodySmall" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            Ignored
          </Text>
        </View>
        <IconButton
          accessibilityLabel={`Stop ignoring ${item.username}`}
          icon="account-check"
          mode="outlined"
          size={22}
          iconColor={theme.colors.primary}
          style={styles.unignoreBtn}
          onPress={() => handleUnignore(item)}
          disabled={unignoreMutation.isPending}
        />
      </Card.Content>
    </Card>
  );

  // Render empty state
  const renderEmptyState = () => {
    if (isLoading) return null;

    return (
      <View style={[styles.emptyWell, {borderColor: theme.colors.outline}]}>
        <Text variant="headlineSmall" style={[styles.emptyTitle, {color: theme.colors.onSurface}]}>
          Nobody ignored
        </Text>
        <Text variant="bodyMedium" style={[styles.emptySubtitle, {color: theme.colors.onSurfaceVariant}]}>
          When you ignore someone they are listed here, and you can stop ignoring them any time.
        </Text>
      </View>
    );
  };

  // Error state
  if (isError) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header>
          <Appbar.BackAction onPress={() => navigation.goBack()} />
          <Appbar.Content title="Ignored people" />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <Text variant="headlineSmall" style={[styles.errorTitle, {color: theme.colors.error}]}>
            Couldn’t load this list
          </Text>
          <Text variant="bodyMedium" style={[styles.errorSubtitle, {color: theme.colors.onSurfaceVariant}]}>
            {error?.message || 'Something went wrong'}
          </Text>
        </View>
      </View>
    );
  }

  // Older servers supply only IDs and may hide ignored profiles from lookup.
  const ignoredUsers = ignoredUsersData?.ignoredUsers ??
    ignoredUsersData?.ignoredUserIds?.map(id => ({
      id, username: `Ignored person · ${id.slice(0, 8)}`, avatarUrl: null,
    })) ?? [];

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <Appbar.Content title="Ignored people" />
      </Appbar.Header>

      {/* Ignored Users List */}
      {isLoading && ignoredUsers.length === 0 ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
          <Text variant="bodyMedium" style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
            Loading ignored users...
          </Text>
        </View>
      ) : (
        <FlatList
          data={ignoredUsers}
          keyExtractor={item => item.id}
          renderItem={renderIgnoredUser}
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
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  loadingText: {
    marginTop: 16,
  },
  emptyWell: {
    marginHorizontal: 24,
    marginTop: 48,
    paddingVertical: 48,
    paddingHorizontal: 24,
    borderRadius: 18,
    borderWidth: 1,
    borderStyle: 'dashed',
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
  },
  card: {
    marginHorizontal: 16,
    marginVertical: 6,
    borderRadius: 18,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarFrame: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  userInfo: {
    flex: 1,
    gap: 2,
  },
  username: {
    fontWeight: '600',
  },
  subtitle: {},
  unignoreBtn: {
    margin: 0,
    width: 48,
    height: 48,
    borderRadius: 12,
  },
});

export default IgnoredUsersScreen;
