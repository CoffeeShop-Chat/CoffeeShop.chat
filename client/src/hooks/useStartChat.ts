import { useMutation } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

/** Open (or ensure) a 1:1 conversation with `userId`, stash them as the
 *  selected chat partner, then jump to the Chat tab. Shared by every
 *  "message this user" entry point (Active tab "say hi", the user action
 *  dialog, the friends list "Message" action) so the open-chat flow only
 *  lives in one place. */
export function useStartChat() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: (userId: string) =>
      apiRequest('POST', '/api/conversations', { recipientId: userId }),
    onSuccess: (_res, userId) => {
      localStorage.setItem('selectedChatUser', userId);
      window.location.href = '/#chat';
    },
    onError: (error: any) => {
      toast({
        title: 'Failed to start chat',
        description: error?.message?.replace(/^\d+: /, ''),
        variant: 'destructive',
      });
    },
  });
}
