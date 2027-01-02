import { MessageCircle } from 'lucide-react';
import { PostItem } from './PostItem';
import type { PostWithAuthor, User } from '@shared/schema';
import type { UseMutationResult } from '@tanstack/react-query';

interface FeedListProps {
  posts: PostWithAuthor[];
  isLoading: boolean;
  /** How far this feed reaches, in the words of its header. */
  scope: string;
  currentUser: User;
  deletePostMutation: UseMutationResult<any, Error, string, unknown>;
  onUserClick: (userId: string, username: string) => void;
  onIgnoreUser: (userId: string) => void;
  onReportPost: (postId: string) => void;
}

export function FeedList({ posts, isLoading, scope, currentUser, deletePostMutation, onUserClick, onIgnoreUser, onReportPost }: FeedListProps) {
  return (
    <div className="space-y-3.5">
      {isLoading ? (
        <>
          {[...Array(3)].map((_, i) => (
            <div key={i} className="rounded-xl border border-border bg-card p-4">
              <div className="animate-pulse space-y-3">
                <div className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-lg bg-muted" />
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-24 rounded bg-muted" />
                    <div className="h-2.5 w-32 rounded bg-muted" />
                  </div>
                </div>
                <div className="h-3.5 w-full rounded bg-muted" />
                <div className="h-3.5 w-3/4 rounded bg-muted" />
              </div>
            </div>
          ))}
        </>
      ) : posts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-5 py-9 text-center">
          <div className="mx-auto mb-3.5 grid h-16 w-16 place-items-center rounded-2xl border border-dashed border-border text-muted-foreground">
            <MessageCircle className="h-7 w-7" />
          </div>
          <h3 className="mb-2 font-display text-3xl leading-none">The board is empty.</h3>
          <p className="mx-auto max-w-[280px] text-sm text-muted-foreground">
            Be the first to leave a note — keep it under twenty words, like a postcard.
          </p>
        </div>
      ) : (
        <>
          {posts.map(post => (
            <PostItem
              key={post.id}
              post={post}
              currentUser={currentUser}
              deletePostMutation={deletePostMutation}
              onUserClick={onUserClick}
              onIgnoreUser={onIgnoreUser}
              onReportPost={onReportPost}
            />
          ))}

          <div className="mt-5 flex items-center gap-2.5">
            <span className="h-px flex-1 bg-border" />
            <span className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground">
              showing latest 100 · {scope}
            </span>
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
    </div>
  );
}
