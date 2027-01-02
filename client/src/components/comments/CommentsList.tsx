import { StampAvatar } from '@/components/ui/StampAvatar';
import type { PostCommentWithAuthor, User } from '@shared/schema';
import type { UseMutationResult } from '@tanstack/react-query';

interface CommentsListProps {
  comments: PostCommentWithAuthor[];
  currentUser: User;
  deleteCommentMutation: UseMutationResult<any, Error, string, unknown>;
  onUserClick: (userId: string, username: string) => void;
  /** Nothing to show yet: the replies are on their way. */
  loading?: boolean;
  /** Set when they could not be loaded. */
  onRetry?: () => void;
}

export function CommentsList({ comments, currentUser, deleteCommentMutation, onUserClick, loading, onRetry }: CommentsListProps) {
  const formatTimeAgo = (date: Date) => {
    const now = new Date();
    const diffInSeconds = Math.floor((now.getTime() - new Date(date).getTime()) / 1000);

    if (diffInSeconds < 60) return `${diffInSeconds}s`;
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h`;
    return `${Math.floor(diffInSeconds / 86400)}d`;
  };

  if (comments.length === 0) {
    const line = 'font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground px-1 py-2';
    if (loading) return <div role="status" className={line}>Loading replies…</div>;
    if (onRetry) {
      return (
        <div role="alert" className="flex items-center gap-2 px-1 py-2 text-sm text-destructive">
          Couldn’t load the replies.
          <button type="button" onClick={onRetry} className="text-primary underline">Try again</button>
        </div>
      );
    }
    return <div className={line}>No replies yet.</div>;
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3 pb-1.5">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">
          {comments.length} {comments.length === 1 ? 'reply' : 'replies'}
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <div className="flex flex-col gap-3.5">
        {comments.map((comment) => (
          <div
            key={comment.id}
            className="flex gap-2.5"
            data-testid={`comment-item-${comment.id}`}
          >
            <StampAvatar seed={comment.author.username} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <button
                  type="button"
                  className="font-display text-[15px] font-medium leading-none text-foreground hover:underline"
                  onClick={() => onUserClick(comment.author.id, comment.author.username)}
                  data-testid={`link-user-${comment.author.id}`}
                >
                  {comment.author.username}
                </button>
                <span
                  className="font-mono text-[10.5px] text-muted-foreground"
                  data-testid={`text-time-${comment.id}`}
                >
                  · {formatTimeAgo(comment.createdAt!)}
                </span>
              </div>
              <p
                className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-snug text-foreground"
                data-testid={`text-comment-content-${comment.id}`}
              >
                {comment.content}
              </p>
              {comment.author.id === currentUser?.id && (
                <div className="mt-1.5 flex items-center gap-3 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
                  <button
                    type="button"
                    className="hover:text-destructive disabled:opacity-50"
                    onClick={() => deleteCommentMutation.mutate(comment.id)}
                    disabled={deleteCommentMutation.isPending}
                    data-testid={`button-delete-comment-${comment.id}`}
                  >
                    delete
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
