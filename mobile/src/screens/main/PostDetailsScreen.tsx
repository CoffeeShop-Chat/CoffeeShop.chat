import React, {useState, useEffect} from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  KeyboardAvoidingView,
  Alert,
} from 'react-native';
import {
  Appbar,
  ActivityIndicator,
  Text,
  Divider,
} from 'react-native-paper';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {useRoute, useNavigation, RouteProp} from '@react-navigation/native';
import type {PostWithAuthor} from '@shared/schema';
import apiClient from '@services/apiClient';
import {useUser} from '@contexts/UserContext';
import {PostCard} from '@components/PostCard';
import {PostActions} from '@components/PostActions';
import {CommentBubble, type Comment} from '@components/CommentBubble';
import {CommentInput} from '@components/CommentInput';
import {PostReportDialog} from '@components/PostReportDialog';
import {
  trackScreenView,
  trackFeedPostViewed,
  trackPostLike,
  trackPostDelete,
} from '@services/analytics';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {KEYBOARD_BEHAVIOR} from '@utils/keyboardBehavior';

type PostDetailsScreenRouteProp = RouteProp<
  {PostDetails: {postId: string}},
  'PostDetails'
>;

/**
 * The post as `GET /api/posts/:id` actually sends it: a public `likeCount` plus
 * the per-caller `likedByMe`. The server never sends liker identities, so like
 * state is read from `likedByMe` — never derived from a list.
 */
interface PostWithLikeState extends PostWithAuthor {
  likedByMe?: boolean;
}

interface PostDetailsResponse {
  post: PostWithLikeState;
  comments: Comment[];
}

interface LikeResponse {
  likeCount: number;
  liked: boolean;
}

export function PostDetailsScreen() {
  const theme = useAppTheme();
  const route = useRoute<PostDetailsScreenRouteProp>();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const {user} = useUser();

  const {postId} = route.params;
  const [reportDialogVisible, setReportDialogVisible] = useState(false);

  const postQueryKey = ['post', postId];

  // Track screen view on mount
  useEffect(() => {
    trackScreenView({screen_name: 'PostDetails', screen_class: 'PostDetailsScreen'});
    trackFeedPostViewed({post_id: postId});
  }, [postId]);

  // Fetch post details
  const {
    data: postData,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: postQueryKey,
    queryFn: async () => {
      return await apiClient.get<PostDetailsResponse>(`/api/posts/${postId}`);
    },
  });

  const post = postData?.post ?? null;
  const comments = postData?.comments ?? [];
  // Like state is server-sent, never guessed: the heart reflects `likedByMe`
  // and the count reflects `likeCount`, both straight off the cached payload
  // (which the optimistic update below writes through).
  const isLiked = post?.likedByMe ?? false;
  const likeCount = post?.likeCount ?? 0;

  // Apply a change to the cached post.
  const patchCachedPost = (patch: Partial<PostWithLikeState>) => {
    queryClient.setQueryData<PostDetailsResponse>(postQueryKey, old =>
      old ? {...old, post: {...old.post, ...patch}} : old,
    );
  };

  // Like/Unlike toggle. `POST` when the post is not yet liked, `DELETE` when it
  // is — both routes are idempotent server-side. The cache is updated
  // optimistically so the heart and the count move on the tap, and rolled back
  // if the request fails (a failed like must not throw a modal at the user).
  const likeMutation = useMutation({
    mutationFn: async (liked: boolean) => {
      const endpoint = `/api/posts/${postId}/like`;
      return liked
        ? await apiClient.delete<LikeResponse>(endpoint)
        : await apiClient.post<LikeResponse>(endpoint);
    },
    onMutate: async (liked: boolean) => {
      await queryClient.cancelQueries({queryKey: postQueryKey});
      const previous = queryClient.getQueryData<PostDetailsResponse>(postQueryKey);
      patchCachedPost({
        likedByMe: !liked,
        likeCount: Math.max(0, (previous?.post.likeCount ?? 0) + (liked ? -1 : 1)),
      });
      return {previous};
    },
    onError: (_err, _liked, context) => {
      // Rollback — the optimistic flip never happened.
      if (context?.previous) {
        queryClient.setQueryData<PostDetailsResponse>(postQueryKey, context.previous);
      }
    },
    onSuccess: data => {
      // The server's count is authoritative (other people like posts too).
      patchCachedPost({likeCount: data.likeCount, likedByMe: data.liked});
      queryClient.invalidateQueries({queryKey: ['posts']});
    },
    onSettled: () => {
      // A rapid like→unlike puts two requests in flight; whichever *responds*
      // last wins the cache, which is not necessarily the one the user tapped
      // last. Refetch once everything has settled so the post converges on the
      // server's truth.
      queryClient.invalidateQueries({queryKey: postQueryKey});
    },
  });

  // Handle like
  const handleLike = () => {
    trackPostLike(postId, !isLiked);
    likeMutation.mutate(isLiked);
  };

  // Add comment mutation
  const addCommentMutation = useMutation({
    mutationFn: async (content: string) => {
      return await apiClient.post<Comment>(`/api/posts/${postId}/comments`, {
        content,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['post', postId]});
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to add comment');
    },
  });

  // Delete post mutation
  const deletePostMutation = useMutation({
    mutationFn: async () => {
      return await apiClient.delete(`/api/posts/${postId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['posts']});
      Alert.alert('Success', 'Post deleted successfully', [
        {text: 'OK', onPress: () => navigation.goBack()},
      ]);
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to delete post');
    },
  });

  // Report post - open the detailed report dialog
  const handleReport = () => {
    setReportDialogVisible(true);
  };

  // Handle report dialog close
  const handleReportDialogDismiss = () => {
    setReportDialogVisible(false);
  };

  // Handle report success
  const handleReportSuccess = () => {
    Alert.alert('Success', 'Post has been reported and will be reviewed by moderators.');
    queryClient.invalidateQueries({queryKey: ['post', postId]});
  };

  // Handle report error
  const handleReportError = (errorMessage: string) => {
    Alert.alert('Error', errorMessage);
  };

  // Handle delete post
  const handleDelete = () => {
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
            deletePostMutation.mutate();
          },
        },
      ],
    );
  };

  // Delete comment mutation
  const deleteCommentMutation = useMutation({
    mutationFn: async (commentId: string) => {
      return await apiClient.delete(`/api/posts/${postId}/comments/${commentId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({queryKey: ['post', postId]});
      Alert.alert('Success', 'Comment deleted');
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to delete comment');
    },
  });

  // Handle comment submission
  const handleAddComment = (content: string) => {
    addCommentMutation.mutate(content);
  };

  // Handle delete comment
  const handleDeleteComment = (comment: Comment) => {
    Alert.alert(
      'Delete Comment',
      'Are you sure you want to delete this comment?',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => deleteCommentMutation.mutate(comment.id),
        },
      ],
    );
  };

  // Render comment item
  const renderComment = ({item}: {item: Comment}) => {
    const canDeleteComment = !!(user && item.userId === user.id);
    return (
      <CommentBubble
        comment={item}
        onLongPress={() => handleDeleteComment(item)}
        canDelete={canDeleteComment}
      />
    );
  };

  // Error state
  if (isError) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header>
          <Appbar.BackAction onPress={() => navigation.goBack()} />
          <Appbar.Content title="Post" />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <View
            style={[
              styles.errorRing,
              {
                borderColor: theme.colors.error,
                backgroundColor: theme.colors.errorContainer,
              },
            ]}>
            <Text
              variant="bodyLarge"
              style={[styles.errorText, {color: theme.colors.error}]}>
              Error loading post
            </Text>
            <Text
              variant="bodySmall"
              style={[styles.errorSubtext, {color: theme.colors.onErrorContainer}]}>
              {error?.message || 'Something went wrong'}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  const canDelete = !!(post && user && post.author.id === user.id);

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={KEYBOARD_BEHAVIOR}>
      {/* Header */}
      <Appbar.Header>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <Appbar.Content title="Post" />
      </Appbar.Header>

      {/* Content */}
      {isLoading || !post ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
          <Text
            variant="bodyMedium"
            style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
            Loading post...
          </Text>
        </View>
      ) : (
        <>
          <FlatList
            data={comments}
            keyExtractor={item => item.id}
            renderItem={renderComment}
            ListHeaderComponent={
              <>
                {/* Post */}
                <PostCard
                  post={post}
                  showActions
                  actionsSlot={
                    <PostActions
                      likeCount={likeCount}
                      commentCount={comments.length}
                      isLiked={isLiked}
                      onLike={handleLike}
                      onComment={() => {}}
                      onReport={handleReport}
                      onDelete={handleDelete}
                      canDelete={canDelete}
                      disabled={likeMutation.isPending || deletePostMutation.isPending}
                    />
                  }
                />

                {/* Comments Header */}
                {comments.length > 0 && (
                  <>
                    <Divider style={styles.divider} />
                    <View style={styles.commentsHeader}>
                      <Text
                        variant="titleSmall"
                        style={{color: theme.colors.onSurface}}>
                        Comments ({comments.length})
                      </Text>
                    </View>
                  </>
                )}
              </>
            }
            ListEmptyComponent={
              post && (
                <View style={styles.emptyState}>
                  <Text
                    variant="bodyMedium"
                    style={[styles.emptyText, {color: theme.colors.onSurface}]}>
                    No comments yet
                  </Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    Be the first to comment!
                  </Text>
                </View>
              )
            }
            contentContainerStyle={styles.listContent}
          />

          {/* Comment Input */}
          <CommentInput
            onSubmit={handleAddComment}
            disabled={addCommentMutation.isPending}
          />
        </>
      )}

      {/* Post Report Dialog */}
      <PostReportDialog
        visible={reportDialogVisible}
        onDismiss={handleReportDialogDismiss}
        postId={postId}
        onSuccess={handleReportSuccess}
        onError={handleReportError}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  errorRing: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 6,
  },
  errorText: {
    fontWeight: '600',
  },
  errorSubtext: {
    textAlign: 'center',
  },
  listContent: {
    paddingBottom: 16,
  },
  divider: {
    marginVertical: 16,
  },
  commentsHeader: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  emptyState: {
    padding: 32,
    alignItems: 'center',
  },
  emptyText: {
    fontWeight: '600',
    marginBottom: 4,
  },
});

export default PostDetailsScreen;
