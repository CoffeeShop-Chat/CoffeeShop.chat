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
import { ChevronLeft, ChevronRight, ThumbsUp } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { StampAvatar } from '@/components/ui/StampAvatar';

interface FeatureRequest {
  id: string;
  userId: string;
  description: string;
  status: string;
  priority: string;
  votes: number;
  adminNotes: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  user: {
    username: string;
  };
}

export default function FeatureRequestsQueue() {
  const [requests, setRequests] = useState<FeatureRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [selectedRequest, setSelectedRequest] = useState<FeatureRequest | null>(null);
  const [editedStatus, setEditedStatus] = useState('');
  const [editedPriority, setEditedPriority] = useState('');
  const [editedNotes, setEditedNotes] = useState('');
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadRequests();
  }, [statusFilter, page]);

  async function loadRequests() {
    try {
      setLoading(true);
      const response = await fetch(
        `/api/admin/support/feature-requests?status=${statusFilter}&limit=${pageSize}&page=${page + 1}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load feature requests');

      const data = await response.json();
      setRequests(data);
    } catch (error) {
      console.error('Error loading feature requests:', error);
      toast({
        title: 'Error',
        description: 'Failed to load feature requests',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  function openRequestDialog(request: FeatureRequest) {
    setSelectedRequest(request);
    setEditedStatus(request.status);
    setEditedPriority(request.priority);
    setEditedNotes(request.adminNotes || '');
  }

  async function handleUpdate() {
    if (!selectedRequest) return;

    try {
      await apiRequest('PATCH', `/api/admin/support/feature-requests/${selectedRequest.id}`, {
        status: editedStatus,
        priority: editedPriority,
        adminNotes: editedNotes || undefined,
      });

      toast({
        title: 'Success',
        description: 'Feature request updated successfully',
      });

      setSelectedRequest(null);
      loadRequests();
    } catch (error) {
      console.error('Error updating feature request:', error);
      toast({
        title: 'Error',
        description: 'Failed to update feature request',
        variant: 'destructive',
      });
    }
  }

  function getStatusDotClass(status: string) {
    switch (status) {
      case 'pending':
        return 'bg-warn';
      case 'under_review':
        return 'bg-warn';
      case 'planned':
        return 'bg-muted-foreground';
      case 'in_progress':
        return 'bg-warn';
      case 'completed':
        return 'bg-success';
      case 'dismissed':
        return 'bg-destructive';
      default:
        return 'bg-muted-foreground';
    }
  }

  function getPriorityDotClass(priority: string) {
    switch (priority) {
      case 'high':
        return 'bg-destructive';
      case 'medium':
        return 'bg-warn';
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
            —— feature requests ——
          </p>
          <h2 className="font-display text-2xl font-medium leading-none text-foreground">
            Feature Requests
            {!loading && requests.length > 0 && (
              <span className="ml-2 font-mono text-base font-normal text-muted-foreground">
                {requests.length}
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
            <SelectItem value="under_review">Under Review</SelectItem>
            <SelectItem value="planned">Planned</SelectItem>
            <SelectItem value="in_progress">In Progress</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="dismissed">Dismissed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="py-10 text-center font-mono text-xs uppercase tracking-cap text-muted-foreground">
          Loading…
        </div>
      ) : requests.length === 0 ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center">
          <p className="font-display text-lg text-foreground">Nothing on the wishlist</p>
          <p className="mt-1 font-mono text-xs uppercase tracking-cap text-muted-foreground">
            No {statusFilter.replace('_', ' ')} feature requests
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((request) => (
            <div
              key={request.id}
              className="cursor-pointer rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40"
              onClick={() => openRequestDialog(request)}
            >
              <div className="flex items-start gap-3">
                <StampAvatar seed={request.user.username} size="sm" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm text-foreground">
                      {request.user.username}
                    </span>
                    <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                      #{request.id.slice(0, 8)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                      <span className={`h-1.5 w-1.5 rounded-full ${getStatusDotClass(request.status)}`} />
                      {request.status.replace('_', ' ')}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                      <span className={`h-1.5 w-1.5 rounded-full ${getPriorityDotClass(request.priority)}`} />
                      {request.priority}
                    </span>
                    {request.votes > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                        <ThumbsUp className="h-3 w-3" />
                        {request.votes}
                      </span>
                    )}
                  </div>

                  <p className="line-clamp-2 text-sm text-foreground">{request.description}</p>

                  <div className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                    Submitted {new Date(request.createdAt).toLocaleDateString()}
                    {request.completedAt && (
                      <> · Completed {new Date(request.completedAt).toLocaleDateString()}</>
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
          disabled={requests.length < pageSize || loading}
        >
          Next
          <ChevronRight className="h-4 w-4 ml-1" />
        </Button>
      </div>

      {selectedRequest && (
        <Dialog open={!!selectedRequest} onOpenChange={() => setSelectedRequest(null)}>
          <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display">Feature Request #{selectedRequest.id.slice(0, 8)}</DialogTitle>
              <DialogDescription className="font-mono text-[11px] uppercase tracking-cap">
                From {selectedRequest.user.username} · {new Date(selectedRequest.createdAt).toLocaleString()}
                {selectedRequest.votes > 0 && ` · ${selectedRequest.votes} votes`}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <StampAvatar seed={selectedRequest.user.username} size="base" />
                <div>
                  <p className="font-medium text-sm text-foreground">{selectedRequest.user.username}</p>
                  <p className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                    Submitted {new Date(selectedRequest.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>

              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Description</label>
                <p className="mt-1.5 whitespace-pre-wrap rounded-xl border border-border bg-card p-3 text-sm text-foreground">
                  {selectedRequest.description}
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
                      <SelectItem value="under_review">Under Review</SelectItem>
                      <SelectItem value="planned">Planned</SelectItem>
                      <SelectItem value="in_progress">In Progress</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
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
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <label className="mb-2 block font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Admin Notes</label>
                <Textarea
                  value={editedNotes}
                  onChange={(e) => setEditedNotes(e.target.value)}
                  placeholder="Add internal notes about this feature request..."
                  rows={4}
                />
              </div>

              <div className="flex justify-end gap-2 pt-4">
                <Button variant="outline" onClick={() => setSelectedRequest(null)}>
                  Cancel
                </Button>
                <Button onClick={handleUpdate}>
                  Update Request
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
