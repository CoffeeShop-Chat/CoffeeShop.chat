import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Send } from 'lucide-react';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { useUser } from '@/contexts/UserContext';
import type { UseMutationResult } from '@tanstack/react-query';
import { replyKeyAction } from '@/lib/replyKey';

interface CommentInputProps {
  postId: string;
  createCommentMutation: UseMutationResult<any, Error, { postId: string; content: string }, unknown>;
}

export function CommentInput({ postId, createCommentMutation }: CommentInputProps) {
  const { user } = useUser();
  const [commentContent, setCommentContent] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedContent = commentContent.trim();
    if (!trimmedContent) return;

    if (trimmedContent.length > 500) {
      alert('Comment cannot exceed 500 characters');
      return;
    }

    createCommentMutation.mutate(
      { postId, content: trimmedContent },
      {
        onSuccess: () => {
          setCommentContent('');
        },
      }
    );
  };

  return (
    <form onSubmit={handleSubmit} data-testid={`comment-form-${postId}`}>
      <div className="flex items-center gap-2.5">
        {user?.username && <StampAvatar seed={user.username} size="sm" />}
        <div className="flex flex-1 items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5">
          <Textarea
            value={commentContent}
            onChange={(e) => setCommentContent(e.target.value.replace(/\r?\n/g, ' '))}
            onKeyDown={(e) => {
              if (replyKeyAction({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }) === 'send') {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder="add a reply…"
            rows={1}
            className="min-h-0 flex-1 resize-none border-0 bg-transparent px-0 py-1 text-[14px] leading-snug shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
            maxLength={500}
            disabled={createCommentMutation.isPending}
            data-testid={`textarea-comment-${postId}`}
          />
        </div>
        <Button
          type="submit"
          aria-label="Post comment"
          size="icon"
          disabled={!commentContent.trim() || createCommentMutation.isPending}
          className="h-9 w-9 flex-none rounded-full"
          data-testid={`button-submit-comment-${postId}`}
        >
          <Send className="h-4 w-4" />
        </Button>
      </div>
      {commentContent.length > 0 && (
        <div className="mt-1 pr-12 text-right font-mono text-[10.5px] text-muted-foreground">
          {commentContent.length}/500
        </div>
      )}
    </form>
  );
}
