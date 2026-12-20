import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ChevronDown, ChevronRight, AlertTriangle, Shield, Eye, User, Settings, HelpCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';

interface UserReportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onBlocked?: () => void;
  reportedUserId: string;
  reportedUserName: string;
  reporterUserId: string;
  context?: 'profile' | 'conversation';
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
      'Hate speech or discrimination',
      'Doxxing (sharing personal information)'
    ]
  },
  {
    id: 'inappropriate',
    title: 'Inappropriate Content',
    icon: <Shield className="h-4 w-4 text-warn" />,
    reasons: [
      'Spam or excessive messaging',
      'Sexual content or solicitation',
      'Graphic violence or disturbing content',
      'Self-harm or suicide content'
    ]
  },
  {
    id: 'deceptive',
    title: 'Deceptive Behavior',
    icon: <Eye className="h-4 w-4 text-purple-500 dark:text-purple-400" />,
    reasons: [
      'Impersonation or fake profiles',
      'Scams or fraudulent activity',
      'Catfishing or false identity',
      'Misinformation or false claims'
    ]
  },
  {
    id: 'privacy',
    title: 'Privacy & Safety',
    icon: <User className="h-4 w-4 text-primary" />,
    reasons: [
      'Sharing private conversations without consent',
      'Stalking or unwanted contact',
      'Inappropriate contact with minors',
      'Suspected underage account',
      'Location tracking or surveillance'
    ]
  },
  {
    id: 'violations',
    title: 'Platform Violations',
    icon: <Settings className="h-4 w-4 text-muted-foreground dark:text-muted-foreground" />,
    reasons: [
      'Selling illegal goods or services',
      'Copyright infringement',
      'Bot or automated messaging',
      'Circumventing blocks or bans'
    ]
  },
  {
    id: 'other',
    title: 'Other',
    icon: <HelpCircle className="h-4 w-4 text-muted-foreground dark:text-muted-foreground" />,
    reasons: ['Something else (please explain below)']
  }
];

export function UserReportDialog({
  isOpen,
  onClose,
  onBlocked,
  reportedUserId,
  reportedUserName,
  context
}: UserReportDialogProps) {
  const [expandedCategories, setExpandedCategories] = useState<string[]>([]);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [customReason, setCustomReason] = useState('');
  const [blockUser, setBlockUser] = useState(false);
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
        description: "You must select at least one reason for reporting this user.",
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
      const response = await apiRequest('POST', '/api/users/report', {
        blockUser,
        reportedUserId,
        reasons: selectedReasons,
        customReason: customReason.trim() || null,
        timestamp: new Date().toISOString(),
        contextType: context ?? 'profile',
      });

      const blocked = (await response.json()).blockApplied === true;
      toast({
        title: blocked ? "Reported and blocked" : "Report submitted",
        description: blocked
          ? `${reportedUserName} can no longer message you.`
          : blockUser
            ? "Your report was filed. Use Ignore to block this user."
            : "Your report was sent for review. Reporting alone does not block messages.",
      });
      if (blocked) {
        for (const key of ['/api/users/active', '/api/users/ignored', '/api/conversations', 'friends', 'friend-requests']) {
          queryClient.invalidateQueries({ queryKey: [key] });
        }
      }

      // Reset form and close
      setBlockUser(false);
      setSelectedReasons([]);
      setCustomReason('');
      setExpandedCategories([]);
      onClose();
      if (blocked) onBlocked?.();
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
      setBlockUser(false);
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
            Report {reportedUserName}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground dark:text-muted-foreground">
            Choose up to 10 reasons for review.
            {context === 'conversation' && ' We attach up to 20 recent messages from both of you. Audio is excluded.'}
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
                      disabled={!selectedReasons.includes(reason) && selectedReasons.length >= 10}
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

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={blockUser} disabled={isSubmitting}
              onChange={event => setBlockUser(event.target.checked)} />
            <span>Also block {reportedUserName}. This stops their messages and removes any friendship.</span>
          </label>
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
              {isSubmitting ? 'Submitting...' : blockUser ? 'Report and block' : 'Submit Report'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
