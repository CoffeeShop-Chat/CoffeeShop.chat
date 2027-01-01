import { useState, useEffect } from 'react';
import { useQuery, useMutation, useIsMutating, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { ApiError, apiRequest } from '@/lib/queryClient';
import { useUser } from '@/contexts/UserContext';
import { useToast } from '@/hooks/use-toast';
import { UserActionDialog } from '@/components/ui/user-action-dialog';
import { PostReportDialog } from './PostReportDialog';
import { trackFeedPostCreated, trackFeedPostViewed } from '@/lib/analytics';
import { FeedList } from './FeedList';
import { serverSentence } from '@/lib/errorText';
import { refreshAfterIgnore } from '@/lib/ignoredPeople';
import { openLocationSettings } from '@/lib/profileSection';
import type { PostWithAuthor } from '@shared/schema';

export function FeedTab({ newPost, setNewPost }: { newPost: string; setNewPost: (value: string) => void }) {
  const { user, setUser, authReady, csrfToken, locationStatus, setLocationStatus } = useUser();
  // Check for BOTH GPS coordinates AND city/country location
  // Use explicit null/undefined checks to handle valid 0,0 coordinates at equator/prime meridian
  const hasGPS = (user?.latitude !== null && user?.latitude !== undefined &&
                  user?.longitude !== null && user?.longitude !== undefined);
  const hasCity = (user?.country && user?.city);
  const hasLocation = hasGPS || hasCity;
  // Use local mode for users with location, global for users without location
  const feedMode = hasLocation ? 'local' : 'global';
  const scope = hasCity ? 'city only' : hasGPS ? '50 km' : 'global';
  const [selectedUser, setSelectedUser] = useState<{ id: string; username: string } | null>(null);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [reportingPost, setReportingPost] = useState<{ id: string; content: string } | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const wordCount = newPost.trim().split(/\s+/).filter(word => word.length > 0).length;
  // The draft survives navigation, so its in-flight state has to survive too.
  const publishKey = ["publish-post", user?.id];
  const publishing = useIsMutating({ mutationKey: publishKey }) > 0;
  const canPost = !publishing && newPost.trim().length > 0 && wordCount <= 20 && !!csrfToken &&
    !!user?.locationVersion && locationStatus === "ready";

  // Fetch posts
  const { data: posts = [], isLoading, error: feedError } = useQuery({
    queryKey: ['/api/posts', feedMode, user?.id, user?.locationVersion],
    queryFn: async ({ signal }) => {
      const endpoint = feedMode === 'local' ? '/api/posts/local' : '/api/posts/global';
      const response = await apiRequest('GET', endpoint, undefined, signal);
      return response.json() as Promise<PostWithAuthor[]>;
    },
    enabled: authReady && !!user && locationStatus !== "pending",
    gcTime: 0,
    refetchInterval: 45000, // Every 45 s (was 20 s; load test 2026-12-16)
  });

  // Create post mutation
  const createPostMutation = useMutation({
    mutationKey: publishKey,
    mutationFn: async (content: string) => {
      const response = await apiRequest('POST', '/api/posts', {
        content, expectedLocationVersion: user?.locationVersion,
      });
      return response.json();
    },
    onSuccess: (data) => {
      const content = newPost.trim();
      setNewPost('');
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
      toast({
        title: "posted",
        description: "Your note is on the board."
      });

      // Track feed post creation
      trackFeedPostCreated({
        post_id: data?.id,
        content_length: content.length,
      });
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === "LOCATION_CHANGED") {
        setLocationStatus("pending");
        try {
          const current = await (await apiRequest("GET", "/api/users/me")).json();
          if (current.id !== user?.id) throw new Error("Account changed");
          setUser(current);
          setLocationStatus({ error: "Your location changed. Confirm where to post this draft." });
        } catch {
          setLocationStatus({ error: "Could not check your new location. Reconnect and check your profile." });
        }
        return;
      }
      toast({
        title: "Failed to post",
        description: serverSentence(error, "Your post was not published. Try again in a moment."),
        variant: "destructive"
      });
    }
  });

  // Delete post mutation
  const deletePostMutation = useMutation({
    mutationFn: async (postId: string) => {
      const response = await apiRequest('DELETE', `/api/posts/${postId}`, undefined);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
      toast({
        title: "Deleted!",
        description: "Your post has been removed."
      });
    },
    onError: (error) => {
      toast({
        title: "Failed to delete",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  // Ignore user mutation
  const ignoreUserMutation = useMutation({
    mutationFn: async (userId: string) => {
      const response = await apiRequest('POST', `/api/users/${userId}/ignore`, undefined);
      return response.json();
    },
    onSuccess: () => {
      refreshAfterIgnore(queryClient);
      toast({
        title: "User ignored",
        description: "You won't see posts from this user anymore."
      });
    },
    onError: (error) => {
      toast({
        title: "Failed to ignore user",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  const handleSubmitPost = () => {
    if (canPost) {
      createPostMutation.mutate(newPost.trim());
    }
  };

  const handleIgnoreUser = (userId: string) => {
    ignoreUserMutation.mutate(userId);
  };

  const handleReportPost = (postId: string) => {
    const post = posts.find(p => p.id === postId);
    if (post) {
      setReportingPost({ id: postId, content: post.content });
      setReportDialogOpen(true);
    }
  };

  // Track when posts are viewed
  useEffect(() => {
    if (posts.length > 0) {
      // Track viewing the first post in the feed as a proxy for feed engagement
      trackFeedPostViewed({
        post_type: feedMode,
      });
    }
  }, [posts.length, feedMode]);

  if (!user) return null;

  const overWordLimit = wordCount > 20;

  return (
    <div className="px-5 pt-5 pb-10 space-y-5">
      {/* Eyebrow header */}
      <div className="flex items-baseline justify-between">
        <div>
          <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
            —— {feedMode} · latest ——
          </div>
          <h2 className="mt-1 font-display text-3xl leading-none">
            {hasCity ? `${user.city} feed` : hasGPS ? "Brewing nearby" : "Global feed"}
          </h2>
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          {scope}
        </span>
      </div>

      {/* Composer */}
      <div className="rounded-xl border border-border bg-card p-3.5 shadow-paper-1">
        <div className="mb-3 flex items-center justify-between gap-2 text-sm font-medium">
          <span data-testid="post-location">
            {locationStatus === "pending" ? "Checking location…" : hasCity
              ? `Posting from ${user.city}, ${user.country}` : hasGPS ? "Posting nearby · GPS" : "Posting globally"}
          </span>
          <a href="#profile" onClick={openLocationSettings} className="text-primary underline">Change</a>
        </div>
        {user.newAccountPostLimit != null && (
          <p className="mb-2 text-sm text-muted-foreground">
            New accounts can publish {user.newAccountPostLimit} posts every 15 minutes.
          </p>
        )}
        {typeof locationStatus === "object" && (
          <div className="mb-3 space-y-2 rounded-lg bg-muted p-3 text-sm" role="alert">
            <p>{locationStatus.error}</p>
            <Button size="sm" variant="outline" onClick={() => setLocationStatus("ready")}>
              {hasCity ? `Keep ${user.city}` : hasGPS ? "Keep GPS" : "Keep global feed"}
            </Button>
          </div>
        )}
        {createPostMutation.error instanceof ApiError && createPostMutation.error.status === 429 && (
          <p role="alert" className="mb-2 text-sm text-destructive">{createPostMutation.error.message.replace(/^429: /, "")}</p>
        )}
        <div className="flex items-start gap-2.5">
          <StampAvatar seed={user.username} size="sm" />
          <Textarea
            disabled={publishing}
            value={newPost}
            onChange={(e) => setNewPost(e.target.value)}
            placeholder="Share a thought — twenty words, max."
            rows={2}
            maxLength={200}
            className="min-h-0 resize-none border-0 bg-transparent p-0 pt-1 text-[15px] shadow-none focus-visible:ring-0"
            data-testid="input-new-post"
          />
        </div>
        <div className="mt-2 flex items-center gap-2.5 border-t border-dashed border-border pt-2.5">
          <span className={`font-mono text-[11px] ${overWordLimit ? 'text-destructive' : 'text-muted-foreground'}`}>
            {wordCount}/20 words
          </span>
          <span className="flex-1" />
          {newPost.trim().length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={publishing}
              onClick={() => setNewPost('')}
              className="h-auto rounded-stamp px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground"
              data-testid="button-cancel-post"
            >
              cancel
            </Button>
          )}
          <Button
            onClick={handleSubmitPost}
            disabled={!canPost || createPostMutation.isPending}
            className="h-auto gap-1.5 rounded-md bg-primary px-4 py-2 text-[13.5px] text-primary-foreground hover:bg-crema-deep"
            data-testid="button-submit-post"
          >
            {!csrfToken ? 'Loading…' : 'Post'}
            <Send className="h-3 w-3" />
          </Button>
        </div>
      </div>

      {/* Posts List */}
      {feedError ? (
        <p role="status" className="rounded-xl border p-4 text-sm">{feedError.message}</p>
      ) : <FeedList
        posts={posts}
        isLoading={isLoading || locationStatus === "pending"}
        scope={scope}
        currentUser={user}
        deletePostMutation={deletePostMutation}
        onUserClick={(userId, username) => setSelectedUser({ id: userId, username })}
        onIgnoreUser={handleIgnoreUser}
        onReportPost={handleReportPost}
      />}

      {/* User Action Dialog */}
      {selectedUser && (
        <UserActionDialog
          open={!!selectedUser}
          onOpenChange={(open) => !open && setSelectedUser(null)}
          username={selectedUser.username}
          userId={selectedUser.id}
        />
      )}

      {/* Post Report Dialog */}
      {reportingPost && (
        <PostReportDialog
          isOpen={reportDialogOpen}
          onClose={() => {
            setReportDialogOpen(false);
            setReportingPost(null);
          }}
          postId={reportingPost.id}
          postContent={reportingPost.content}
          reporterUserId={user.id}
        />
      )}
    </div>
  );
}
