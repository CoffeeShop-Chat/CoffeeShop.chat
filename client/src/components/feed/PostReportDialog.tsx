import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ChevronDown, ChevronRight, AlertTriangle, Shield, Eye, User, Settings, HelpCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

interface PostReportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  postId: string;
  postContent: string;
  reporterUserId: string;
}

interface ReportCategory {
  id: string;
  title: string;
  icon: React.ReactNode;
  reasons: string[];
}

const reportCategories: ReportCategory[] = [
  {
    id: 'harassment',
    title: 'Harassment & Abuse',
    icon: <AlertTriangle className="h-4 w-4 text-destructive" />,
    reasons: [
      'Bullying or harassment',
      'Threats of violence or harm',
      'Child abuse or exploitation',
      'Hate speech or discrimination',
      'Targeted harassment'
    ]
  },
  {
    id: 'inappropriate',
    title: 'Inappropriate Content',
    icon: <Shield className="h-4 w-4 text-warn" />,
    reasons: [
      'Spam or unwanted advertising',
      'Sexual content',
      'Graphic violence or disturbing content',
      'Self-harm or suicide content'
    ]
  },
  {
    id: 'deceptive',
    title: 'Misinformation',
    icon: <Eye className="h-4 w-4 text-purple-500 dark:text-purple-400" />,
    reasons: [
      'False information or fake news',
      'Scams or fraudulent content',
      'Misleading or deceptive claims',
      'Impersonation'
    ]
  },
  {
    id: 'privacy',
    title: 'Privacy Violation',
    icon: <User className="h-4 w-4 text-primary" />,
    reasons: [
      'Sharing private information without consent',
      'Doxxing',
      'Revealing personal details',
      'Screenshot of private conversations'
    ]
  },
  {
    id: 'violations',
    title: 'Platform Violations',
    icon: <Settings className="h-4 w-4 text-muted-foreground dark:text-muted-foreground" />,
    reasons: [
      'Illegal content',
      'Copyright infringement',
      'Promoting illegal activities',
      'Off-topic or inappropriate for feed'
    ]
  },
  {
    id: 'other',
    title: 'Other',
    icon: <HelpCircle className="h-4 w-4 text-muted-foreground dark:text-muted-foreground" />,
    reasons: ['Something else (please explain below)']
  }
];

export function PostReportDialog({
  isOpen,
  onClose,
  postId,
  postContent,
  reporterUserId
}: PostReportDialogProps) {
  const [expandedCategories, setExpandedCategories] = useState<string[]>([]);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [customReason, setCustomReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const toggleCategory = (categoryId: string) => {
    setExpandedCategories(prev => 
      prev.includes(categoryId) 
        ? prev.filter(id => id !== categoryId)
        : [...prev, categoryId]
    );
  };

  const toggleReason = (reason: string) => {
    setSelectedReasons(prev => 
      prev.includes(reason)
        ? prev.filter(r => r !== reason)
        : [...prev, reason]
    );
  };

  const handleSubmit = async () => {
    if (selectedReasons.length === 0) {
      toast({
        title: "Please select a reason",
        description: "You must select at least one reason for reporting this post.",
        variant: "destructive"
      });
      return;
    }

    // If "Something else" is selected, require custom reason
    if (selectedReasons.includes('Something else (please explain below)') && !customReason.trim()) {
      toast({
        title: "Please explain",
        description: "When selecting 'Something else', please provide an explanation.",
        variant: "destructive"
      });
      return;
    }

    setIsSubmitting(true);

    try {
      const reportData = {
        reasons: selectedReasons,
        customReason: customReason.trim() || null
      };

      // Use apiRequest helper - automatically handles CSRF token and authentication
      const response = await apiRequest('POST', `/api/posts/${postId}/report`, reportData);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || errorData.message || 'Failed to submit report');
      }

      toast({
        title: "Post reported",
        description: "The post has been reported and will be reviewed by moderators.",
        variant: "default"
      });

      // Invalidate cache to refresh feed
      queryClient.invalidateQueries({ queryKey: ['/api/posts/local'] });
      queryClient.invalidateQueries({ queryKey: ['/api/posts/global'] });

      // Reset form and close
      setSelectedReasons([]);
      setCustomReason('');
      setExpandedCategories([]);
      onClose();

    } catch (error) {
      console.error('Error submitting report:', error);
      toast({
        title: "Error",
        description: "Failed to submit report. Please try again.",
        variant: "destructive"
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    if (!isSubmitting) {
      setSelectedReasons([]);
      setCustomReason('');
      setExpandedCategories([]);
      onClose();
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto bg-popover text-popover-foreground">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" />
            Report Post
          </DialogTitle>
          <DialogDescription className="text-muted-foreground dark:text-muted-foreground">
            Please select the reason(s) for reporting this post. This will help us maintain a safe community.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 mt-4">
          {reportCategories.map((category) => (
            <Collapsible
              key={category.id}
              open={expandedCategories.includes(category.id)}
              onOpenChange={() => toggleCategory(category.id)}
            >
              <CollapsibleTrigger asChild>
                <Button
                  variant="outline"
                  className="w-full justify-between p-3 h-auto"
                  data-testid={`category-${category.id}`}
                >
                  <div className="flex items-center gap-2">
                    {category.icon}
                    <span className="font-medium">{category.title}</span>
                  </div>
                  {expandedCategories.includes(category.id) ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </Button>
              </CollapsibleTrigger>
              
              <CollapsibleContent className="mt-2 ml-4 space-y-2">
                {category.reasons.map((reason) => (
                  <div key={reason} className="flex items-center gap-2">
                    <Button
                      variant={selectedReasons.includes(reason) ? "default" : "outline"}
                      size="sm"
                      onClick={() => toggleReason(reason)}
                      className="justify-start text-left h-auto p-2 whitespace-normal w-full"
                      data-testid={`reason-${reason.replace(/\s+/g, '-').toLowerCase()}`}
                    >
                      {reason}
                    </Button>
                  </div>
                ))}
              </CollapsibleContent>
            </Collapsible>
          ))}

          {/* Custom reason text area - shown when "Something else" is selected */}
          {selectedReasons.includes('Something else (please explain below)') && (
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">
                Please explain:
              </label>
              <Textarea
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Please provide details about your report..."
                className="min-h-20"
                maxLength={500}
                data-testid="custom-reason-textarea"
              />
              <div className="text-xs text-muted-foreground dark:text-muted-foreground text-right">
                {customReason.length}/500
              </div>
            </div>
          )}

          {/* Selected reasons summary */}
          {selectedReasons.length > 0 && (
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">
                Selected reasons:
              </label>
              <div className="flex flex-wrap gap-1">
                {selectedReasons.map((reason) => (
                  <Badge
                    key={reason}
                    variant="secondary"
                    className="text-xs cursor-pointer"
                    onClick={() => toggleReason(reason)}
                    data-testid={`badge-${reason.replace(/\s+/g, '-').toLowerCase()}`}
                  >
                    {reason.length > 30 ? `${reason.substring(0, 30)}...` : reason}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-4">
            <Button
              variant="outline"
              onClick={handleClose}
              disabled={isSubmitting}
              className="flex-1"
              data-testid="button-cancel-report"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={isSubmitting || selectedReasons.length === 0}
              className="flex-1 bg-destructive hover:bg-destructive text-white dark:hover:bg-destructive"
              data-testid="button-submit-report"
            >
              {isSubmitting ? 'Submitting...' : 'Submit Report'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
