import { CaseControls, canDecide, useCaseWork } from "./CaseControls";
import { starsFromStored } from "@/lib/ratingDisplay";
import { ReportGuidance } from "./ReportGuidance";
import type { CaseWork } from "@shared/moderation";
import { RiskTimeline } from "./RiskTimeline";
import { useObservationFields } from "./ObservationPanel";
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

type PostReportAction = 'dismiss' | 'delete_post' | 'review';
const actions = {
  dismiss: {
    title: 'Dismiss report',
    description: 'This will close the report without further action.',
    success: 'Report dismissed',
  },
  delete_post: {
    title: 'Delete post',
    description: 'This will permanently delete the post and mark the report as reviewed. This action cannot be undone.',
    success: 'Post deleted successfully',
  },
  review: {
    title: 'Mark reviewed',
    description: 'The post is already gone. Record your decision and close this report.',
    success: 'Report marked as reviewed',
  },
};

interface PostReport {
  id: string;
  reporterId: string;
  postId: string;
  reasons: string[];
  customReason?: string;
  status: string;
  work?: CaseWork;
  reportTimestamp: string;
  reporter: {
    username: string;
  };
  post: {
    id: string;
    content: string | null;
    createdAt: string | null;
    deleted: boolean;
    author: {
      id: string | null;
      username: string;
      averageRating: number;
    };
  };
}

export default function PostReportsQueue({ reportId, onResolved, onWorkChanged }: { reportId?: string; onResolved?: () => void; onWorkChanged?: () => void } = {}) {
  const [reports, setReports] = useState<PostReport[]>([]);
  const workStale = useCaseWork("post",reports,setReports);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [selectedReport, setSelectedReport] = useState<PostReport | null>(null);
  const [actionType, setActionType] = useState<PostReportAction | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const comparison = useObservationFields(!!selectedReport?.post.content);
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadReports();
  }, [statusFilter, page, reportId]);

  async function loadReports() {
    try {
      setLoading(true);
      setLoadFailed(false);
      const response = await fetch(
        `/api/admin/post-reports?status=${statusFilter}&limit=${pageSize}&offset=${page * pageSize}${reportId ? "&id=" + encodeURIComponent(reportId) : ""}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load post reports');

      const data = await response.json();
      setReports(data);
    } catch (error) {
      setLoadFailed(true);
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

  async function handleAction(report: PostReport, action: PostReportAction) {
    try {
      await apiRequest('PATCH', `/api/admin/post-reports/${report.id}/action`, {
        action,
        adminNotes: adminNotes || undefined,
        ...(comparison.observation && {observation: comparison.observation}),
      });

      toast({
        title: 'Success',
        description: actions[action].success,
      });

      comparison.reset();
      setSelectedReport(null);
      setActionType(null);
      setAdminNotes('');
      if (onResolved) onResolved();
      else loadReports();
    } catch (error) {
      console.error('Error performing action:', error);
      toast({
        title: 'Error',
        description: error instanceof Error && error.message.startsWith('409:') ? error.message.slice(5) : 'Failed to perform action',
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

  const decisionBlocked = !!selectedReport && !reports.some(row =>
    row.id === selectedReport.id && row.status === "pending" && canDecide(row.work));
  if (loadFailed) return <Button variant="outline" onClick={loadReports}>Retry loading reports</Button>;
  if (reportId && !loading && !reports.length) return <p>This report is no longer pending.</p>;

  if (loading && reports.length === 0) {
    return (
      <div className="space-y-6">
        {!reportId && <SectionHead />}
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <p className="font-mono text-sm uppercase tracking-cap text-muted-foreground">Loading reports…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!reportId && <SectionHead />}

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
                          ⭐ {report.post.author.averageRating ? starsFromStored(report.post.author.averageRating).toFixed(1) : '—'}
                        </span>
                      </div>
                      <p className="flex items-center gap-1.5 font-mono text-[11px] tracking-cap text-muted-foreground">
                        <StampAvatar seed={report.reporter.username} size="sm" className="!h-4 !w-4 !rounded text-[9px]" />
                        reported by {report.reporter.username} · {formatDate(report.reportTimestamp)}
                      </p>
                      {report.post.author.id && <RiskTimeline userId={report.post.author.id} username={report.post.author.username} currentCase={report.id}/>}
                    </div>
                  </div>
                  <span className="inline-flex flex-none items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                    <i className={`h-1.5 w-1.5 rounded-full ${statusDotClass(report.status)}`} />
                    {report.status}
                  </span>
                </div>

              {workStale && report.status === "pending" && <p role="status" className="text-sm text-warn-text">Ownership may be out of date. Refresh the case before acting.</p>}
              {report.status === "closed" && <p role="status">This case is no longer pending.</p>}
              {report.status === "pending" && <ReportGuidance report={report}/>}
              <CaseControls kind="post" id={report.id} work={report.work}
                refresh={() => {void loadReports(); onWorkChanged?.();}}
                onChange={work => {
                  setReports(rows=>rows.map(row=>row.id===report.id ? {...row,work} : row));
                  onWorkChanged?.();
                }} />
                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="mb-2 font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Reported post content</p>
                  {report.post.deleted && <p className="text-sm font-medium text-warn-text">Post deleted</p>}
                  <p className="text-foreground">{report.post.content ?? "Evidence no longer available"}</p>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
                    {report.post.createdAt && `Posted ${formatDate(report.post.createdAt)}`}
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

                {report.status === 'pending' && canDecide(report.work) && (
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
                      variant={report.post.deleted ? 'default' : 'destructive'}
                      size="sm"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType(report.post.deleted ? 'review' : 'delete_post');
                      }}
                    >
                      {!report.post.deleted && <Trash2 className="w-4 h-4 mr-2" />}
                      {report.post.deleted ? actions.review.title : actions.delete_post.title}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {!reportId && <div className="flex items-center justify-between pt-2">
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
          </div>}
        </>
      )}

      <AlertDialog open={!!selectedReport && !!actionType} onOpenChange={() => {
        comparison.reset();
        setSelectedReport(null);
        setActionType(null);
        setAdminNotes('');
      }}>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {actionType && actions[actionType].title}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {actionType && actions[actionType].description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {comparison.fields}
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
          {decisionBlocked && <p role="alert">The case status or reviewer changed. Cancel and check the case before acting.</p>}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={decisionBlocked}
              onClick={() => selectedReport && actionType && handleAction(selectedReport, actionType)}
              className={actionType === 'delete_post' ? 'bg-destructive hover:bg-destructive' : ''}
            >
              {actionType && actions[actionType].title}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
