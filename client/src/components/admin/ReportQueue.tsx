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
import { AlertTriangle, UserX, X, ChevronLeft, ChevronRight, Shield } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { StampAvatar } from '@/components/ui/StampAvatar';

interface Report {
  id: string;
  reporterId: string;
  reportedUserId: string;
  reasons: string[];
  customReason?: string;
  status: string;
  reportTimestamp: string;
  contextType: string;
  reporter: {
    username: string;
  };
  reportedUser: {
    username: string;
    averageRating: number;
  };
}

interface EvidenceMessage {
  id: string;
  senderId: string;
  content: string;
  messageCreatedAt: string;
}

type ActionType = 'dismiss' | 'warn_user' | 'restrict_user' | 'ban_user';

const actionDialogCopy: Record<ActionType, { title: string; description: string; confirmLabel: string }> = {
  dismiss: {
    title: 'Dismiss Report',
    description: 'This will mark the report against',
    confirmLabel: 'Dismiss',
  },
  warn_user: {
    title: 'Warn User',
    description: 'This will send a warning to',
    confirmLabel: 'Warn User',
  },
  restrict_user: {
    title: 'Restrict User',
    description: 'This will restrict messaging for 72 hours for',
    confirmLabel: 'Restrict 72h',
  },
  ban_user: {
    title: 'Ban User',
    description: 'This will permanently ban',
    confirmLabel: 'Ban User',
  },
};

export default function ReportQueue() {
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [actionType, setActionType] = useState<ActionType | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [evidence, setEvidence] = useState<Record<string, EvidenceMessage[]>>({});
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadReports();
  }, [statusFilter, page]);

  async function loadReports() {
    try {
      setLoading(true);
      const response = await fetch(
        `/api/admin/reports?status=${statusFilter}&limit=${pageSize}&offset=${page * pageSize}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load reports');

      const data = await response.json();
      setReports(data);
    } catch (error) {
      console.error('Error loading reports:', error);
      toast({
        title: 'Error',
        description: 'Failed to load reports',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleAction(report: Report, action: ActionType) {
    try {
      await apiRequest('PATCH', `/api/admin/reports/${report.id}/action`, {
        action,
        adminNotes: adminNotes || undefined,
      });

      const actionDescriptions: Record<typeof action, string> = {
        dismiss: 'Report dismissed',
        warn_user: 'User warned successfully',
        restrict_user: 'User restricted successfully',
        ban_user: 'User banned successfully',
      };

      toast({
        title: 'Success',
        description: actionDescriptions[action],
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

  async function loadEvidence(reportId: string) {
    if (evidence[reportId]) {
      setEvidence((e) => {
        const rest = { ...e };
        delete rest[reportId];
        return rest;
      });
      return;
    }
    try {
      const res = await fetch(`/api/admin/reports/${reportId}/evidence`, { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setEvidence((e) => ({ ...e, [reportId]: data.evidence }));
      }
    } catch (error) {
      console.error('Error loading evidence:', error);
    }
  }

  function formatDate(dateString: string) {
    return new Date(dateString).toLocaleString();
  }

  function statusDotClass(status: string) {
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
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— inbox ——</div>
          <h2 className="font-display text-2xl font-medium leading-none text-foreground">
            Reports · {reports.length} {statusFilter}
          </h2>
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="reviewed">Reviewed</SelectItem>
            <SelectItem value="dismissed">Dismissed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Reports List */}
      {loading ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <p className="font-mono text-sm uppercase tracking-cap text-muted-foreground">Loading reports…</p>
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <AlertTriangle className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
          <p className="font-display text-lg text-foreground">All clear here.</p>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            No {statusFilter} reports
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <div
              key={report.id}
              className="space-y-4 rounded-xl border border-border bg-card p-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <StampAvatar seed={report.reportedUser.username} />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-base text-foreground">
                        {report.reportedUser.username}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                        ⭐ {report.reportedUser.averageRating || 0}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                        <i className={`h-1.5 w-1.5 rounded-full ${statusDotClass(report.status)}`} />
                        {report.status}
                      </span>
                    </div>
                    <p className="flex items-center gap-1.5 font-mono text-[11px] tracking-cap text-muted-foreground">
                      <StampAvatar seed={report.reporter.username} size="sm" className="!h-4 !w-4 !rounded text-[9px]" />
                      reported by {report.reporter.username} · {formatDate(report.reportTimestamp)}
                    </p>
                  </div>
                </div>
                {report.status === 'pending' && (
                  <div className="flex flex-none gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('dismiss');
                      }}
                    >
                      <X className="w-4 h-4 mr-1" />
                      Dismiss
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('warn_user');
                      }}
                    >
                      <AlertTriangle className="w-4 h-4 mr-1" />
                      Warn
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('restrict_user');
                      }}
                    >
                      <Shield className="w-4 h-4 mr-1" />
                      Restrict 72h
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('ban_user');
                      }}
                    >
                      <UserX className="w-4 h-4 mr-1" />
                      Ban User
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Reasons</p>
                <div className="flex flex-wrap gap-1.5">
                  {report.reasons.map((reason, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground"
                    >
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

              {report.contextType === 'conversation' && (
                <div className="mt-3">
                  <Button variant="outline" size="sm" onClick={() => loadEvidence(report.id)}>
                    {evidence[report.id] ? 'Hide' : 'View'} conversation evidence
                  </Button>
                  {evidence[report.id] && (
                    <div className="mt-2 max-h-64 overflow-y-auto rounded border p-2 space-y-1">
                      {evidence[report.id].length === 0 ? (
                        <p className="font-mono text-[11px] text-muted-foreground">
                          No evidence captured — the snapshot may have failed at filing time.
                        </p>
                      ) : (
                        evidence[report.id].map((m) => (
                          <div
                            key={m.id}
                            className={m.senderId === report.reportedUserId ? 'text-destructive' : 'text-muted-foreground'}
                          >
                            <span className="font-mono text-[10px] mr-2">
                              {new Date(m.messageCreatedAt).toLocaleString()}
                            </span>
                            <span className="font-semibold mr-1">
                              {m.senderId === report.reportedUserId ? report.reportedUser.username : report.reporter.username}:
                            </span>
                            {m.content}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {reports.length > 0 && (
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
          <span className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            Page {page + 1}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => p + 1)}
            disabled={reports.length < pageSize}
          >
            Next
            <ChevronRight className="w-4 h-4 ml-1" />
          </Button>
        </div>
      )}

      {/* Action Confirmation Dialog */}
      <AlertDialog open={!!selectedReport && !!actionType} onOpenChange={() => {
        setSelectedReport(null);
        setActionType(null);
        setAdminNotes('');
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {actionType && actionDialogCopy[actionType].title}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <span>
                {actionType && actionDialogCopy[actionType].description}{' '}
                <strong>{selectedReport?.reportedUser.username}</strong>.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-2">
            <label className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Admin Notes (optional)</label>
            <Textarea
              placeholder="Add notes about your decision..."
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              rows={3}
            />
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => selectedReport && actionType && handleAction(selectedReport, actionType)}
              className={actionType === 'ban_user' ? 'bg-destructive hover:bg-destructive/90' : ''}
            >
              {actionType && actionDialogCopy[actionType].confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
