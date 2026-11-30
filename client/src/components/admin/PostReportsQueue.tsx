import { useState, useEffect } from 'react';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { useToast } from '../ui/use-toast';
import { FileText, Trash2, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { StampAvatar } from '@/components/ui/StampAvatar';

interface PostReport {
  id: string;
  reporterId: string;
  postId: string;
  reasons: string[];
  customReason?: string;
  status: string;
  reportTimestamp: string;
  reporter: {
    username: string;
  };
  post: {
    id: string;
    content: string;
    createdAt: string;
    author: {
      username: string;
      averageRating: number;
    };
  };
}

export default function PostReportsQueue() {
  const [reports, setReports] = useState<PostReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [selectedReport, setSelectedReport] = useState<PostReport | null>(null);
  const [actionType, setActionType] = useState<'dismiss' | 'delete_post' | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadReports();
  }, [statusFilter, page]);

  async function loadReports() {
    try {
      setLoading(true);
      const response = await fetch(
        `/api/admin/post-reports?status=${statusFilter}&limit=${pageSize}&offset=${page * pageSize}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load post reports');

      const data = await response.json();
      setReports(data);
    } catch (error) {
      console.error('Error loading post reports:', error);
      toast({
        title: 'Error',
        description: 'Failed to load post reports',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleAction(report: PostReport, action: 'dismiss' | 'delete_post') {
    try {
      await apiRequest('PATCH', `/api/admin/post-reports/${report.id}/action`, {
        action,
        adminNotes: adminNotes || undefined,
      });

      toast({
        title: 'Success',
        description: action === 'dismiss' ? 'Report dismissed' : 'Post deleted successfully',
      });

      setSelectedReport(null);
      setActionType(null);
      setAdminNotes('');
      loadReports();
    } catch (error) {
      console.error('Error performing action:', error);
      toast({
        title: 'Error',
        description: 'Failed to perform action',
        variant: 'destructive',
      });
    }
  }

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // Severity dot color per reason, using design tokens only.
  const getReasonDot = (reason: string): string => {
    const lowerReason = reason.toLowerCase();
    if (lowerReason.includes('harassment') || lowerReason.includes('hate')) return 'bg-destructive';
    if (lowerReason.includes('spam') || lowerReason.includes('inappropriate')) return 'bg-warn';
    if (lowerReason.includes('misinformation') || lowerReason.includes('false')) return 'bg-primary';
    if (lowerReason.includes('privacy') || lowerReason.includes('doxxing')) return 'bg-destructive';
    return 'bg-muted-foreground';
  };

  const statusDotClass = (status: string): string => {
    switch (status) {
      case 'pending':
        return 'bg-warn';
      case 'reviewed':
        return 'bg-success';
      case 'dismissed':
        return 'bg-muted-foreground';
      default:
        return 'bg-muted-foreground';
    }
  };

  const SectionHead = () => (
    <div className="flex items-end justify-between gap-4">
      <div>
        <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— moderation queue ——</div>
        <h2 className="font-display text-2xl font-medium leading-none text-foreground">
          Post reports · {reports.length} {statusFilter}
        </h2>
      </div>
      <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value); setPage(0); }}>
        <SelectTrigger className="w-[180px]">
          <SelectValue placeholder="Filter by status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="pending">Pending</SelectItem>
          <SelectItem value="reviewed">Reviewed</SelectItem>
          <SelectItem value="dismissed">Dismissed</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );

  if (loading && reports.length === 0) {
    return (
      <div className="space-y-6">
        <SectionHead />
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <p className="font-mono text-sm uppercase tracking-cap text-muted-foreground">Loading reports…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHead />

      {reports.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <FileText className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
          <h3 className="font-display text-lg text-foreground">
            {statusFilter === 'pending' ? 'All caught up.' : 'Nothing here.'}
          </h3>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            {statusFilter === 'pending'
              ? 'No posts have been reported'
              : `No ${statusFilter} post reports`}
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-4">
            {reports.map((report) => (
              <div
                key={report.id}
                className="space-y-4 rounded-xl border border-border bg-card p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <StampAvatar seed={report.post.author.username} />
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-base text-foreground">
                          {report.post.author.username}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                          ⭐ {report.post.author.averageRating ? report.post.author.averageRating.toFixed(1) : '—'}
                        </span>
                      </div>
                      <p className="flex items-center gap-1.5 font-mono text-[11px] tracking-cap text-muted-foreground">
                        <StampAvatar seed={report.reporter.username} size="sm" className="!h-4 !w-4 !rounded text-[9px]" />
                        reported by {report.reporter.username} · {formatDate(report.reportTimestamp)}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex flex-none items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                    <i className={`h-1.5 w-1.5 rounded-full ${statusDotClass(report.status)}`} />
                    {report.status}
                  </span>
                </div>

                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="mb-2 font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Reported post content</p>
                  <p className="text-foreground">{report.post.content}</p>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
                    Posted {formatDate(report.post.createdAt)}
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Report reasons</p>
                  <div className="flex flex-wrap gap-1.5">
                    {report.reasons.map((reason, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground"
                      >
                        <i className={`h-1.5 w-1.5 rounded-full ${getReasonDot(reason)}`} />
                        {reason}
                      </span>
                    ))}
                  </div>
                  {report.customReason && (
                    <blockquote className="mt-2 border-l-2 border-border pl-3 font-mono text-[12px] text-muted-foreground">
                      “{report.customReason}”
                    </blockquote>
                  )}
                </div>

                {report.status === 'pending' && (
                  <div className="flex gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('dismiss');
                      }}
                    >
                      <X className="w-4 h-4 mr-2" />
                      Dismiss Report
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('delete_post');
                      }}
                    >
                      <Trash2 className="w-4 h-4 mr-2" />
                      Delete Post
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2">
            <Button
              variant="outline"
              disabled={page === 0}
              onClick={() => setPage(p => p - 1)}
            >
              <ChevronLeft className="w-4 h-4 mr-2" />
              Previous
            </Button>
            <span className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
              Page {page + 1}
            </span>
            <Button
              variant="outline"
              disabled={reports.length < pageSize}
              onClick={() => setPage(p => p + 1)}
            >
              Next
              <ChevronRight className="w-4 h-4 ml-2" />
            </Button>
          </div>
        </>
      )}

      <AlertDialog open={!!selectedReport && !!actionType} onOpenChange={() => {
        setSelectedReport(null);
        setActionType(null);
        setAdminNotes('');
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {actionType === 'dismiss' ? 'Dismiss Report' : 'Delete Post'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {actionType === 'dismiss'
                ? 'This will mark the report as dismissed. The post will remain visible.'
                : 'This will permanently delete the post and mark the report as reviewed. This action cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4">
            <label className="mb-2 block font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
              Admin Notes (optional)
            </label>
            <Textarea
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Add notes about your decision..."
              rows={3}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => selectedReport && actionType && handleAction(selectedReport, actionType)}
              className={actionType === 'delete_post' ? 'bg-destructive hover:bg-destructive' : ''}
            >
              {actionType === 'dismiss' ? 'Dismiss' : 'Delete Post'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
