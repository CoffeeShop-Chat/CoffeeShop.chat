import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { StampAvatar } from '@/components/ui/StampAvatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Heart, Trash2, MoreHorizontal, UserX, Flag, MessageCircle } from 'lucide-react';
import { CommentsList } from '@/components/comments/CommentsList';
import { CommentInput } from '@/components/comments/CommentInput';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/hooks/use-toast';
import { commentErrorMessage } from '@/lib/commentError';
import { apiClient } from '@/lib/apiClient';
import type { PostWithAuthor, User, PostCommentWithAuthor } from '@shared/schema';
import type { UseMutationResult } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface PostItemProps {
  post: PostWithAuthor;
  currentUser: User;
  deletePostMutation: UseMutationResult<any, Error, string, unknown>;
  onUserClick: (userId: string, username: string) => void;
  onIgnoreUser: (userId: string) => void;
  onReportPost: (postId: string) => void;
}

export function PostItem({ post, currentUser, deletePostMutation, onUserClick, onIgnoreUser, onReportPost }: PostItemProps) {
  const [showComments, setShowComments] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const queryClient = useQueryClient();

  const formatTimeAgo = (date: Date) => {
    const now = new Date();
    const diffInSeconds = Math.floor((now.getTime() - new Date(date).getTime()) / 1000);

    if (diffInSeconds < 60) return `${diffInSeconds}s ago`;
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`;
    return `${Math.floor(diffInSeconds / 86400)}d ago`;
  };

  // Fetch comments for this post
  const { data: comments = [], isFetching, isError, refetch } = useQuery<PostCommentWithAuthor[]>({
    queryKey: ['comments', post.id],
    queryFn: async () => {
      const response = await apiClient.get(`/api/posts/${post.id}/comments`);
      return response.data;
    },
    enabled: showComments, // Only fetch when comments are shown
    staleTime: 0, // Opened again: load again
  });

  // The feed is read again every 45 s and brings a new count. Without this an
  // open thread kept saying "No replies yet" under "1 reply".
  const commentCount = post.commentCount || 0;
  useEffect(() => {
    if (showComments && comments.length !== commentCount) void refetch();
  }, [commentCount]); // only on a new count

  // Create comment mutation
  const createCommentMutation = useMutation({
    mutationFn: async ({ postId, content }: { postId: string; content: string }) => {
      const response = await apiClient.post(`/api/posts/${postId}/comments`, { content });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['comments', post.id] });
      // The post's reply count comes from the feed query; refresh it too.
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
    },
    // Say why. The text stays in the box so nothing typed is lost.
    onError: (error) => toast({ title: "Reply not posted", description: commentErrorMessage(error), variant: "destructive" }),
  });

  // Delete comment mutation
  const deleteCommentMutation = useMutation({
    mutationFn: async (commentId: string) => {
      await apiClient.delete(`/api/posts/${post.id}/comments/${commentId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['comments', post.id] });
      // The post's reply count comes from the feed query; refresh it too.
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
    },
  });

  const { toast } = useToast();
  const like = useMutation({
    mutationFn: async (liked: boolean) => {
      const path = `/api/posts/${post.id}/like`;
      const response = liked ? await apiClient.post(path) : await apiClient.delete(path);
      return response.data as { liked: boolean; likeCount: number };
    },
    onSuccess: ({ liked, likeCount }) => {
      queryClient.setQueriesData<PostWithAuthor[]>({ queryKey: ["/api/posts"] }, previous =>
        Array.isArray(previous) ? previous.map(item => item.id === post.id
          ? { ...item, likedByMe: liked, likeCount } : item) : previous);
    },
    onError: () => toast({ title: "Could not update like. Try again.", variant: "destructive" }),
  });
  const liked = like.isPending ? like.variables : !!post.likedByMe;
  const likeCount = Math.max(0, (post.likeCount ?? 0) + Number(liked) - Number(!!post.likedByMe));

  return (
    <article className="rounded-xl border border-border bg-card p-4 shadow-paper-1" data-testid={`post-item-${post.id}`}>
      <header className="mb-2.5 flex items-center gap-3">
        <StampAvatar seed={post.author.username} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <button
              type="button"
              className="truncate font-display text-lg leading-none text-foreground hover:underline"
              onClick={() => onUserClick(post.author.id, post.author.username)}
              data-testid={`link-user-${post.author.id}`}
            >
              {post.author.username}
            </button>
            <span className="font-mono text-[10.5px] text-muted-foreground" data-testid={`text-time-${post.id}`}>
              · {formatTimeAgo(post.createdAt!)}
            </span>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label="Post options"
              variant="ghost"
              size="icon"
              className="h-7 w-7 flex-none text-muted-foreground hover:text-foreground"
              data-testid={`button-post-menu-${post.id}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {post.author.id !== currentUser?.id && (
              <>
                <DropdownMenuItem
                  onClick={() => onIgnoreUser(post.author.id)}
                  data-testid={`menu-ignore-user-${post.author.id}`}
                >
                  <UserX className="w-4 h-4 mr-2" />
                  Ignore this user
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onReportPost(post.id)}
                  data-testid={`menu-report-post-${post.id}`}
                >
                  <Flag className="w-4 h-4 mr-2" />
                  Report this post
                </DropdownMenuItem>
              </>
            )}
            {post.author.id === currentUser?.id && (
              <DropdownMenuItem
                onClick={() => setConfirmDelete(true)}
                disabled={deletePostMutation.isPending}
                className="text-destructive focus:text-destructive"
                data-testid={`menu-delete-post-${post.id}`}
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Delete post
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this post?</AlertDialogTitle>
            <AlertDialogDescription>It and its replies are removed for everyone. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deletePostMutation.mutate(post.id)}
              data-testid={`confirm-delete-post-${post.id}`}
            >
              Delete post
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <p className="whitespace-pre-wrap break-words text-[15.5px] leading-relaxed text-foreground" data-testid={`text-post-content-${post.id}`}>{post.content}</p>

      <div className="mt-3 flex items-center gap-2.5 border-t border-dashed border-border pt-2.5">
        <Button variant="ghost" size="sm" disabled={like.isPending} aria-pressed={liked}
          aria-label={liked ? "Unlike post" : "Like post"} data-testid={`like-${post.id}`}
          className={`gap-1.5 font-mono text-xs ${liked ? "text-primary" : "text-muted-foreground"}`}
          onClick={() => like.mutate(!liked)}>
          <Heart className="h-4 w-4" fill={liked ? "currentColor" : "none"} />
          {likeCount}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-auto gap-1.5 rounded-stamp px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground"
          onClick={() => setShowComments(!showComments)}
          data-testid={`button-toggle-comments-${post.id}`}
        >
          <MessageCircle className="h-3 w-3" />
          {commentCount === 0 ? 'Reply' : `${commentCount} ${commentCount === 1 ? 'reply' : 'replies'}`}
        </Button>
      </div>

      {showComments && (
          <div className="mt-3 space-y-3">
            <CommentsList
              comments={comments}
              currentUser={currentUser}
              deleteCommentMutation={deleteCommentMutation}
              onUserClick={onUserClick}
              loading={isFetching}
              onRetry={isError ? () => void refetch() : undefined}
            />
            <CommentInput
              postId={post.id}
              createCommentMutation={createCommentMutation}
            />
          </div>
        )}
    </article>
  );
}
