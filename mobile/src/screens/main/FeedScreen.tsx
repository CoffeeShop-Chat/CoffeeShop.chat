import React, {useState, useEffect, useCallback} from 'react';
import {View, StyleSheet, FlatList, RefreshControl, Alert} from 'react-native';
import {Appbar, FAB, ActivityIndicator, Text} from 'react-native-paper';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {useNavigation, useFocusEffect, useIsFocused} from '@react-navigation/native';
import type {PostWithAuthor} from '@shared/schema';
import apiClient from '@services/apiClient';
import {useUser} from '@contexts/UserContext';
import {PostCard} from '@components/PostCard';
import {PostActions} from '@components/PostActions';
import {EmailVerificationBanner} from '@components/EmailVerificationBanner';
import {PostReportDialog} from '@components/PostReportDialog';
import {
  trackScreenView,
  trackPostLike,
  trackPostDelete,
} from '@services/analytics';
import {useAppTheme} from '@/theme/cafeQuotidien';

/**
 * A feed post as the server actually sends it. `likeCount` is the public,
 * denormalised counter and `likedByMe` is the per-caller like state — both come
 * straight from `/api/posts/{local,global}`. There is deliberately no liker
 * list: the server never sends liker identities, so like state is read from
 * `likedByMe` and never derived client-side.
 *
 * The feed likewise carries no `comments` array — only the `commentCount` cache
 * (`PostWithAuthor`). The full comment list is a `GET /api/posts/:id` thing.
 */
interface FeedPost extends PostWithAuthor {
  likedByMe?: boolean;
}

interface LikeResponse {
  likeCount: number;
  liked: boolean;
}

/** Variables for the like toggle: the post, and whether it is liked *now*. */
interface LikeVars {
  postId: string;
  liked: boolean;
}

export function FeedScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const {user} = useUser();

  // Determine feed type based on user location
  // Users with location see Local feed, users without see Global feed
  const hasLocation = user && (
    (user.latitude !== null && user.latitude !== undefined && 
     user.longitude !== null && user.longitude !== undefined) ||
    (user.city && user.country)
  );
  
  const feedType = hasLocation ? 'local' : 'global';
  const feedTitle = user?.city ? `${user.city} · City only` : hasLocation ? 'Nearby · 50 km' : 'Global Feed';

  const [reportDialogVisible, setReportDialogVisible] = useState(false);
  const [reportingPostId, setReportingPostId] = useState<string | null>(null);

  // Track screen view on mount
  useEffect(() => {
    trackScreenView({screen_name: 'Feed', screen_class: 'FeedScreen'});
  }, []);

  const feedQueryKey = ['posts', feedType, user?.id, user?.locationVersion];

  // Fetch posts - use correct endpoint based on feed type
  const {
    data: postsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: feedQueryKey,
    queryFn: async () => {
      // Local feed uses /api/posts/local, Global uses /api/posts/global
      const endpoint = feedType === 'local' ? '/api/posts/local' : '/api/posts/global';
      const response = await apiClient.get<FeedPost[]>(endpoint);
      // API returns array directly, not wrapped in posts object
      return Array.isArray(response) ? response : [];
    },
    staleTime: 30000, // 30 seconds
    // Poll for other users' new posts (mirrors web's FeedTab), only while shown.
    refetchInterval: isFocused ? 20000 : false,
  });

  // FeedScreen stays mounted across tab switches, so without this, posts
  // from other users only showed up after an app restart or the next poll
  // tick. Refetch immediately whenever the Feed tab regains focus, instead
  // of waiting up to 20s for the poll above.
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch]),
  );

  // Apply a change to a single post in the cached feed page.
  const patchCachedPost = (postId: string, patch: Partial<FeedPost>) => {
    queryClient.setQueryData<FeedPost[]>(feedQueryKey, old =>
      (old ?? []).map(p => (p.id === postId ? {...p, ...patch} : p)),
    );
  };

  // Like/Unlike toggle. `POST` when the post is not yet liked, `DELETE` when it
  // is — both routes are idempotent server-side. The cache is updated
  // optimistically so the heart and the count move on the tap, and rolled back
  // if the request fails (a failed like must not throw a modal at the user).
  const likeMutation = useMutation({
    mutationFn: async ({postId, liked}: LikeVars) => {
      const endpoint = `/api/posts/${postId}/like`;
      return liked
        ? await apiClient.delete<LikeResponse>(endpoint)
        : await apiClient.post<LikeResponse>(endpoint);
    },
    onMutate: async ({postId, liked}: LikeVars) => {
      await queryClient.cancelQueries({queryKey: feedQueryKey});
      const previous = queryClient.getQueryData<FeedPost[]>(feedQueryKey);
      patchCachedPost(postId, {
        likedByMe: !liked,
        likeCount: Math.max(
          0,
          (previous?.find(p => p.id === postId)?.likeCount ?? 0) + (liked ? -1 : 1),
        ),
      });
      return {previous};
    },
    onError: (_err, _vars, context) => {
      // Rollback — the optimistic flip never happened.
      if (context?.previous) {
        queryClient.setQueryData<FeedPost[]>(feedQueryKey, context.previous);
      }
    },
    onSuccess: (data, {postId}: LikeVars) => {
      // The server's count is authoritative (other people like posts too).
      patchCachedPost(postId, {likeCount: data.likeCount, likedByMe: data.liked});
      queryClient.invalidateQueries({queryKey: ['post', postId]});
    },
    onSettled: () => {
      // A rapid like→unlike puts two requests in flight; whichever *responds*
      // last wins the cache, which is not necessarily the one the user tapped
      // last. Refetch once everything has settled so the feed converges on the
      // server's truth instead of waiting out `staleTime`.
      queryClient.invalidateQueries({queryKey: feedQueryKey});
    },
  });

  // Delete post mutation
  const deletePostMutation = useMutation({
    mutationFn: async (postId: string) => {
      return await apiClient.delete(`/api/posts/${postId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['posts']});
      Alert.alert('Success', 'Post deleted successfully');
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to delete post');
    },
  });

  // Handle create post
  const handleCreatePost = () => {
    // @ts-ignore - navigation types
    navigation.navigate('CreatePost');
  };

  // Handle post press
  const handlePostPress = (postId: string) => {
    // @ts-ignore - navigation types
    navigation.navigate('PostDetails', {postId});
  };

  // Handle like
  const handleLike = (postId: string, liked: boolean) => {
    trackPostLike(postId, !liked);
    likeMutation.mutate({postId, liked});
  };

  // Handle report - open the detailed report dialog
  const handleReport = (postId: string) => {
    setReportingPostId(postId);
    setReportDialogVisible(true);
  };

  // Handle report dialog close
  const handleReportDialogDismiss = () => {
    setReportDialogVisible(false);
    setReportingPostId(null);
  };

  // Handle report success
  const handleReportSuccess = () => {
    Alert.alert('Success', 'Post has been reported and will be reviewed by moderators.');
    queryClient.invalidateQueries({queryKey: ['posts']});
  };

  // Handle report error
  const handleReportError = (errorMessage: string) => {
    Alert.alert('Error', errorMessage);
  };

  // Handle delete
  const handleDelete = (postId: string) => {
    Alert.alert(
      'Delete Post',
      'Are you sure you want to delete this post? This action cannot be undone.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            trackPostDelete(postId);
            deletePostMutation.mutate(postId);
          },
        },
      ],
    );
  };

  // Render post item
  const renderPost = ({item}: {item: FeedPost}) => {
    const isLiked = item.likedByMe ?? false;
    const likeCount = item.likeCount ?? 0;
    // The server sends the `commentCount` cache, never a `comments` array — this
    // used to read `item.comments?.length`, so the badge was always 0.
    const commentCount = item.commentCount ?? 0;
    const canDelete = !!(user && item.author.id === user.id);

    return (
      <PostCard
        post={item}
        onPress={() => handlePostPress(item.id)}
        showActions
        actionsSlot={
          <PostActions
            likeCount={likeCount}
            commentCount={commentCount}
            isLiked={isLiked}
            onLike={() => handleLike(item.id, isLiked)}
            onComment={() => handlePostPress(item.id)}
            onReport={() => handleReport(item.id)}
            onDelete={() => handleDelete(item.id)}
            canDelete={canDelete}
            disabled={likeMutation.isPending || deletePostMutation.isPending}
          />
        }
      />
    );
  };

  // Render empty state
  const renderEmptyState = () => {
    if (isLoading) return null;

    return (
      <View style={styles.emptyState}>
        <Text
          variant="headlineSmall"
          style={[styles.emptyTitle, {color: theme.colors.onSurface}]}>
          No posts yet
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.emptySubtitle, {color: theme.colors.onSurfaceVariant}]}>
          {hasLocation
            ? 'Be the first to share something with your local community!'
            : 'Be the first to share something with the global community!'}
        </Text>
      </View>
    );
  };

  // Error state
  if (isError) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header elevated>
          <Appbar.Content title={feedTitle} />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <Text
            variant="headlineSmall"
            style={[styles.errorTitle, {color: theme.colors.error}]}>
            Error Loading Posts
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

  const posts = postsData || [];

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header elevated>
        <Appbar.Content
          title={feedTitle}
          subtitle={hasLocation ? 'Posts from people nearby' : 'Posts from everywhere'}
        />
      </Appbar.Header>

      {/* Email Verification Banner */}
      <EmailVerificationBanner />

      {/* Posts List */}
      {isLoading && posts.length === 0 ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
          <Text
            variant="bodyMedium"
            style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
            Loading posts...
          </Text>
        </View>
      ) : (
        <FlatList
          data={posts}
          keyExtractor={item => item.id}
          renderItem={renderPost}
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

      {/* Create Post FAB — circular primary. The scene is a flex sibling laid
          out ABOVE the tab bar (not an overlay), so `bottom` is measured from
          the scene's own edge, not the bar: 16 sits it just above the list. */}
      <FAB
        icon="pencil"
        accessibilityLabel="New Post"
        onPress={handleCreatePost}
        color={theme.colors.onPrimary}
        style={[styles.fab, {backgroundColor: theme.colors.primary}]}
      />

      {/* Post Report Dialog */}
      {reportingPostId && (
        <PostReportDialog
          visible={reportDialogVisible}
          onDismiss={handleReportDialogDismiss}
          postId={reportingPostId}
          onSuccess={handleReportSuccess}
          onError={handleReportError}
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
    paddingTop: 8,
    paddingBottom: 88, // clears the FAB (bottom 16 + 56 circle + 16 gap)
    gap: 12,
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
  fab: {
    position: 'absolute',
    right: 16,
    // 16 from the scene's bottom edge. (The prior 82 was the sheet's web
    // layout assumption — where the FAB had to clear the tab bar — which
    // double-counts the bar here, since the native scene sits above it.)
    bottom: 16,
    borderRadius: 28,
  },
});

export default FeedScreen;
