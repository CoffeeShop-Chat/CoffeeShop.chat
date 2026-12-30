import React, {useEffect, useState} from 'react';
import {View, StyleSheet, FlatList, RefreshControl, Alert} from 'react-native';
import {Appbar, ActivityIndicator, Text, FAB, SegmentedButtons, Surface} from 'react-native-paper';
import {useQuery, useQueryClient, useMutation} from '@tanstack/react-query';
import {useIsFocused, useNavigation} from '@react-navigation/native';
import type {Conversation} from '@shared/schema';
import apiClient from '@services/apiClient';
import {refreshChatLists} from '@services/chatLists';
import {useWebSocket} from '@contexts/WebSocketContext';
import {ConversationCard} from '@components/ConversationCard';
import {EmailVerificationBanner} from '@components/EmailVerificationBanner';
import {useAppTheme} from '@/theme/cafeQuotidien';

// API returns array directly, not wrapped in object
type ConversationsResponse = Conversation[];

export function ConversationsScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const {onMessage} = useWebSocket();

  const [filterType, setFilterType] = useState<'all' | 'unread' | 'favorites'>('all');

  // Fetch conversations
  const {
    data: conversationsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['conversations'],
    queryFn: async () => {
      return await apiClient.get<ConversationsResponse>('/api/conversations');
    },
    staleTime: 30000, // 30 seconds
    // This screen stays mounted under an open chat and behind the other tabs.
    // While hidden it does not reload with every message; it catches up when
    // shown again, and keeps its list meanwhile however long that takes.
    subscribed: isFocused,
    gcTime: Infinity,
  });

  // WebSocket: Listen for new messages to update conversation list
  useEffect(() => {
    const unsubscribe = onMessage(() => {
      // Refetch conversations to update last message and unread count
      refreshChatLists(queryClient);
    });

    return unsubscribe;
  }, [queryClient, onMessage]);

  // Delete conversation mutation
  const deleteConversationMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiClient.delete(`/api/conversations/${userId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['conversations']});
      Alert.alert('Success', 'Conversation deleted');
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to delete conversation');
    },
  });

  // Add to favorites mutation
  const addToFavoritesMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiClient.post(`/api/users/favorites`, {userId});
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['conversations']});
      Alert.alert('Success', 'Added to favorites');
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to add to favorites');
    },
  });

  // Remove from favorites mutation
  const removeFromFavoritesMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiClient.delete(`/api/users/favorites/${userId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['conversations']});
      Alert.alert('Success', 'Removed from favorites');
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to remove from favorites');
    },
  });

  // Handle conversation press
  const handleConversationPress = (conversation: Conversation) => {
    // @ts-ignore - navigation types
    navigation.navigate('Chat', {
      userId: conversation.otherUser.id,
      username: conversation.otherUser.username,
    });
  };

  // Handle conversation long press (show options menu)
  const handleConversationLongPress = (conversation: Conversation) => {
    const isFavorite = conversation.isFavorite;
    const buttons = [
      {
        text: isFavorite ? 'Remove from Favorites' : 'Add to Favorites',
        onPress: () => {
          if (isFavorite) {
            removeFromFavoritesMutation.mutate(conversation.otherUser.id);
          } else {
            addToFavoritesMutation.mutate(conversation.otherUser.id);
          }
        },
      },
      {
        text: 'Delete Conversation',
        style: 'destructive' as const,
        onPress: () => {
          Alert.alert(
            'Delete Conversation',
            `Are you sure you want to delete your conversation with ${conversation.otherUser.username}?`,
            [
              {text: 'Cancel', style: 'cancel'},
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => deleteConversationMutation.mutate(conversation.otherUser.id),
              },
            ],
          );
        },
      },
      {text: 'Cancel', style: 'cancel' as const},
    ];

    Alert.alert(`${conversation.otherUser.username}`, 'Choose an action', buttons);
  };

  // Render conversation item
  const renderConversation = ({item}: {item: Conversation}) => (
    <ConversationCard
      conversation={item}
      onPress={() => handleConversationPress(item)}
      onLongPress={() => handleConversationLongPress(item)}
    />
  );

  // Hairline separator between rows inside the Surface list card
  const renderSeparator = () => (
    <View style={[styles.rowSeparator, {backgroundColor: theme.colors.outline}]} />
  );

  // Render empty state
  const renderEmptyState = () => {
    if (isLoading) return null;

    return (
      <View style={styles.emptyState}>
        <Text variant="headlineSmall" style={styles.emptyTitle}>
          No conversations yet
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.emptySubtitle, {color: theme.colors.onSurfaceVariant}]}>
          Start a conversation by discovering users nearby
        </Text>
      </View>
    );
  };

  // Error state. A refresh that fails keeps the list already on screen.
  if (isError && !conversationsData) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header elevated>
          <Appbar.Content title="Messages" />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <Text
            variant="headlineSmall"
            style={[styles.errorTitle, {color: theme.colors.error}]}>
            Error Loading Conversations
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
      </View>
    );
  }

  const conversations = conversationsData || [];

  // Filter conversations based on active filter
  const filteredConversations = conversations.filter(conversation => {
    if (filterType === 'unread') {
      return conversation.unreadCount > 0;
    }
    if (filterType === 'favorites') {
      return conversation.isFavorite === true;
    }
    return true; // 'all' filter
  });

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header elevated>
        <Appbar.Content title="Messages" />
      </Appbar.Header>

      {/* Email Verification Banner */}
      <EmailVerificationBanner />

      {/* Filter Tabs */}
      <View style={styles.filterContainer}>
        <SegmentedButtons
          value={filterType}
          onValueChange={(value) => setFilterType(value as 'all' | 'unread' | 'favorites')}
          buttons={[
            {
              value: 'all',
              label: 'All',
              icon: 'message',
            },
            {
              value: 'unread',
              label: 'Unread',
              icon: 'message-badge',
            },
            {
              value: 'favorites',
              label: 'Favorites',
              icon: 'star',
            },
          ]}
          style={styles.segmentedButtons}
        />
      </View>

      {/* Conversations List */}
      {isLoading && conversations.length === 0 ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
          <Text
            variant="bodyMedium"
            style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
            Loading conversations...
          </Text>
        </View>
      ) : (
        <Surface
          style={[
            styles.listCard,
            {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline},
          ]}
          elevation={0}>
          <FlatList
            data={filteredConversations}
            keyExtractor={item => item.otherUser.id}
            renderItem={renderConversation}
            ItemSeparatorComponent={renderSeparator}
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
        </Surface>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  filterContainer: {
    padding: 16,
  },
  segmentedButtons: {
    maxWidth: 400,
    alignSelf: 'center',
  },
  listCard: {
    flex: 1,
    marginHorizontal: 12,
    marginTop: 4,
    marginBottom: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  listContent: {
    paddingVertical: 4,
    flexGrow: 1,
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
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
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 48,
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

export default ConversationsScreen;
