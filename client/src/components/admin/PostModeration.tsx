import { useState, useEffect } from 'react';
import { starsFromStored } from "@/lib/ratingDisplay";
import { Button } from '../ui/button';
import { useToast } from '../ui/use-toast';
import { Trash2, ChevronLeft, ChevronRight, FileText, Star, MapPin } from 'lucide-react';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { apiRequest } from '@/lib/queryClient';

interface Post {
  id: string;
  content: string;
  createdAt: string;
  latitude?: number;
  longitude?: number;
  author: {
    id: string;
    username: string;
    averageRating: number;
  };
}

export default function PostModeration() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadPosts();
  }, [page]);

  async function loadPosts() {
    try {
      setLoading(true);
      const response = await fetch(
        `/api/admin/posts?limit=${pageSize}&offset=${page * pageSize}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load posts');

      const data = await response.json();
      setPosts(data);
    } catch (error) {
      console.error('Error loading posts:', error);
      toast({
        title: 'Error',
        description: 'Failed to load posts',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleDeletePost(postId: string) {
    try {
      await apiRequest('DELETE', `/api/admin/posts/${postId}`, undefined);

      toast({
        title: 'Success',
        description: 'Post deleted successfully',
      });

      setSelectedPost(null);
      loadPosts();
    } catch (error) {
      console.error('Error deleting post:', error);
      toast({
        title: 'Error',
        description: 'Failed to delete post',
        variant: 'destructive',
      });
    }
  }

  function formatDate(dateString: string) {
    return new Date(dateString).toLocaleString();
  }

  function getTimeSince(dateString: string) {
    const seconds = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">
          —— posts ——
        </div>
        <h2 className="mt-1 font-display text-2xl font-medium leading-none text-foreground">
          Moderation queue{posts.length > 0 ? ` · ${posts.length}` : ''}
        </h2>
        <p className="mt-2 font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
          Review and remove inappropriate posts
        </p>
      </div>

      {/* Posts List */}
      {loading ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center">
          <p className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            Brewing the queue…
          </p>
        </div>
      ) : posts.length === 0 ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center">
          <FileText className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
          <h3 className="font-display text-lg font-medium text-foreground">All quiet</h3>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            No posts to review right now
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <div
              key={post.id}
              className="rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/40"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex flex-1 items-start gap-3">
                  <StampAvatar seed={post.author.username} size="sm" />
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <p className="break-all text-xs text-muted-foreground">Post ID · {post.id}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-[15px] font-medium leading-none text-foreground">
                        {post.author.username}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                        <Star className="h-3 w-3 text-primary" />
                        {starsFromStored(post.author.averageRating).toFixed(1)}
                      </span>
                      <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                        {getTimeSince(post.createdAt)}
                      </span>
                      {post.latitude && post.longitude && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          Location
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap border-l-2 border-border pl-3 text-[15px] italic leading-relaxed text-foreground">
                      {post.content}
                    </p>
                    <p className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                      Posted {formatDate(post.createdAt)}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => setSelectedPost(post)}
                  className="ml-4 flex-none"
                >
                  <Trash2 className="w-4 h-4 mr-1" />
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {posts.length > 0 && (
        <div className="flex items-center justify-between pt-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => Math.max(0, p - 1))}
            disabled={page === 0}
          >
            <ChevronLeft className="w-4 h-4 mr-1" />
            Previous
          </Button>
          <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
            Page {page + 1}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => p + 1)}
            disabled={posts.length < pageSize}
          >
            Next
            <ChevronRight className="w-4 h-4 ml-1" />
          </Button>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {selectedPost && (
        <DeleteConfirmDialog
          title="Delete Post"
          description={
            <>
              This will permanently delete the post by <strong>{selectedPost.author.username}</strong>:
              <div className="mt-2 rounded-lg border-l-2 border-border bg-card p-3 text-sm italic text-foreground">
                "{selectedPost.content.substring(0, 100)}{selectedPost.content.length > 100 ? '...' : ''}"
              </div>
            </>
          }
          onConfirm={() => handleDeletePost(selectedPost.id)}
          onClose={() => setSelectedPost(null)}
        />
      )}
    </div>
  );
}
