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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { useToast } from '../ui/use-toast';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { StampAvatar } from '@/components/ui/StampAvatar';

interface BugReport {
  id: string;
  userId: string;
  description: string;
  status: string;
  priority: string;
  adminNotes: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  user: {
    username: string;
  };
}

export default function BugReportsQueue() {
  const [reports, setReports] = useState<BugReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [selectedReport, setSelectedReport] = useState<BugReport | null>(null);
  const [editedStatus, setEditedStatus] = useState('');
  const [editedPriority, setEditedPriority] = useState('');
  const [editedNotes, setEditedNotes] = useState('');
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadReports();
  }, [statusFilter, page]);

  async function loadReports() {
    try {
      setLoading(true);
      const response = await fetch(
        `/api/admin/support/bug-reports?status=${statusFilter}&limit=${pageSize}&page=${page + 1}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load bug reports');

      const data = await response.json();
      setReports(data);
    } catch (error) {
      console.error('Error loading bug reports:', error);
      toast({
        title: 'Error',
        description: 'Failed to load bug reports',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  function openReportDialog(report: BugReport) {
    setSelectedReport(report);
    setEditedStatus(report.status);
    setEditedPriority(report.priority);
    setEditedNotes(report.adminNotes || '');
  }

  async function handleUpdate() {
    if (!selectedReport) return;

    try {
      await apiRequest('PATCH', `/api/admin/support/bug-reports/${selectedReport.id}`, {
        status: editedStatus,
        priority: editedPriority,
        adminNotes: editedNotes || undefined,
      });

      toast({
        title: 'Success',
        description: 'Bug report updated successfully',
      });

      setSelectedReport(null);
      loadReports();
    } catch (error) {
      console.error('Error updating bug report:', error);
      toast({
        title: 'Error',
        description: 'Failed to update bug report',
        variant: 'destructive',
      });
    }
  }

  function getStatusDotClass(status: string) {
    switch (status) {
      case 'pending':
        return 'bg-warn';
      case 'in_progress':
        return 'bg-warn';
      case 'resolved':
        return 'bg-success';
      case 'dismissed':
        return 'bg-destructive';
      default:
        return 'bg-muted-foreground';
    }
  }

  function getPriorityDotClass(priority: string) {
    switch (priority) {
      case 'critical':
        return 'bg-destructive';
      case 'high':
        return 'bg-warn';
      case 'medium':
        return 'bg-muted-foreground';
      case 'low':
        return 'bg-success';
      default:
        return 'bg-muted-foreground';
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-4">
        <div className="space-y-1.5">
          <p className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">
            —— bug reports ——
          </p>
          <h2 className="font-display text-2xl font-medium leading-none text-foreground">
            Bug Reports
            {!loading && reports.length > 0 && (
              <span className="ml-2 font-mono text-base font-normal text-muted-foreground">
                {reports.length}
              </span>
            )}
          </h2>
        </div>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="in_progress">In Progress</SelectItem>
            <SelectItem value="resolved">Resolved</SelectItem>
            <SelectItem value="dismissed">Dismissed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="py-10 text-center font-mono text-xs uppercase tracking-cap text-muted-foreground">
          Loading…
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center">
          <p className="font-display text-lg text-foreground">All quiet here</p>
          <p className="mt-1 font-mono text-xs uppercase tracking-cap text-muted-foreground">
            No {statusFilter.replace('_', ' ')} bug reports
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => (
            <div
              key={report.id}
              className="cursor-pointer rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40"
              onClick={() => openReportDialog(report)}
            >
              <div className="flex items-start gap-3">
                <StampAvatar seed={report.user.username} size="sm" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm text-foreground">
                      {report.user.username}
                    </span>
                    <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                      #{report.id.slice(0, 8)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                      <span className={`h-1.5 w-1.5 rounded-full ${getStatusDotClass(report.status)}`} />
                      {report.status.replace('_', ' ')}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                      <span className={`h-1.5 w-1.5 rounded-full ${getPriorityDotClass(report.priority)}`} />
                      {report.priority}
                    </span>
                  </div>

                  <p className="line-clamp-2 text-sm text-foreground">{report.description}</p>

                  <div className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                    Submitted {new Date(report.createdAt).toLocaleDateString()}
                    {report.resolvedAt && (
                      <> · Resolved {new Date(report.resolvedAt).toLocaleDateString()}</>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setPage(Math.max(0, page - 1))}
          disabled={page === 0 || loading}
        >
          <ChevronLeft className="h-4 w-4 mr-1" />
          Previous
        </Button>

        <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
          Page {page + 1}
        </span>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setPage(page + 1)}
          disabled={reports.length < pageSize || loading}
        >
          Next
          <ChevronRight className="h-4 w-4 ml-1" />
        </Button>
      </div>

      {selectedReport && (
        <Dialog open={!!selectedReport} onOpenChange={() => setSelectedReport(null)}>
          <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display">Bug Report #{selectedReport.id.slice(0, 8)}</DialogTitle>
              <DialogDescription className="font-mono text-[11px] uppercase tracking-cap">
                From {selectedReport.user.username} · {new Date(selectedReport.createdAt).toLocaleString()}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <StampAvatar seed={selectedReport.user.username} size="base" />
                <div>
                  <p className="font-medium text-sm text-foreground">{selectedReport.user.username}</p>
                  <p className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                    Submitted {new Date(selectedReport.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>

              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Description</label>
                <p className="mt-1.5 whitespace-pre-wrap rounded-xl border border-border bg-card p-3 text-sm text-foreground">
                  {selectedReport.description}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-2 block font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Status</label>
                  <Select value={editedStatus} onValueChange={setEditedStatus}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="in_progress">In Progress</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                      <SelectItem value="dismissed">Dismissed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="mb-2 block font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Priority</label>
                  <Select value={editedPriority} onValueChange={setEditedPriority}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="critical">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <label className="mb-2 block font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Admin Notes</label>
                <Textarea
                  value={editedNotes}
                  onChange={(e) => setEditedNotes(e.target.value)}
                  placeholder="Add internal notes about this bug report..."
                  rows={4}
                />
              </div>

              <div className="flex justify-end gap-2 pt-4">
                <Button variant="outline" onClick={() => setSelectedReport(null)}>
                  Cancel
                </Button>
                <Button onClick={handleUpdate}>
                  Update Report
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
