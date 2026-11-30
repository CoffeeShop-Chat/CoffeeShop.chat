import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { MessageCircle, UserX } from 'lucide-react';
import { useLocation } from 'wouter';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { useStartChat } from '@/hooks/useStartChat';
import { BadgeChip } from '@/components/badges/BadgeChip';

interface UserActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  username: string;
  userId: string;
}

export function UserActionDialog({ open, onOpenChange, username, userId }: UserActionDialogProps) {
  const [showIgnoreAlert, setShowIgnoreAlert] = useState(false);
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Ignore user mutation
  const ignoreUserMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest('POST', `/api/users/${userId}/ignore`, {});
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      toast({
        title: "User ignored",
        description: `You will no longer see posts from ${username}.`
      });
      setShowIgnoreAlert(false);
      onOpenChange(false);
    },
    onError: (error) => {
      toast({
        title: "Failed to ignore user",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  // Start chat mutation — shared with the Active tab and the friends list.
  const startChatMutation = useStartChat();

  const { data: profile } = useQuery({
    queryKey: ['/api/users', userId],
    queryFn: async () => {
      const response = await apiRequest('GET', `/api/users/${userId}`, undefined);
      return response.json() as Promise<{ badges?: string[] }>;
    },
    enabled: open,
  });

  const handleChat = () => {
    startChatMutation.mutate(userId, { onSuccess: () => onOpenChange(false) });
  };

  const handleIgnore = () => {
    setShowIgnoreAlert(true);
  };

  const confirmIgnore = () => {
    ignoreUserMutation.mutate();
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle><span className="username-coffee">{username}</span></DialogTitle>
            <DialogDescription>
              Choose an action for this user
            </DialogDescription>
          </DialogHeader>
          {profile?.badges && profile.badges.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Badges</span>
                <span className="h-px flex-1 bg-border" />
                <span className="font-mono text-[11px] text-muted-foreground">{profile.badges.length}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {profile.badges.map((b) => <BadgeChip key={b} interest={b} />)}
              </div>
            </section>
          )}
          <DialogFooter className="flex flex-row gap-2 items-stretch">
            <Button 
              onClick={handleChat} 
              className="flex-1"
              disabled={startChatMutation.isPending}
            >
              <MessageCircle className="w-4 h-4 mr-2" />
              Chat
            </Button>
            <Button 
              onClick={handleIgnore} 
              variant="destructive" 
              className="flex-1"
            >
              <UserX className="w-4 h-4 mr-2" />
              Ignore
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showIgnoreAlert} onOpenChange={setShowIgnoreAlert}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ignore <span className="username-coffee">{username}</span>?</AlertDialogTitle>
            <AlertDialogDescription>
              You will no longer see posts from this user, and they won't be able to see your posts or profile. This action can be undone from your settings.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction 
              onClick={confirmIgnore}
              disabled={ignoreUserMutation.isPending}
            >
              Yes, ignore user
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}