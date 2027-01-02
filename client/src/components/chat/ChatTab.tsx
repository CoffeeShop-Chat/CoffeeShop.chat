import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { StampAvatar } from '@/components/ui/StampAvatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { MessageCircle, MoreHorizontal, Trash2, UserX, Star } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { useUser } from '@/contexts/UserContext';
import { isBot } from '@/lib/botUtils';
import { botAvatar } from '@/lib/avatar';
import { ignoredNotice, refreshAfterIgnore } from '@/lib/ignoredPeople';
import { useToast } from '@/hooks/use-toast';
import { ChatWindow } from './ChatWindow';
import type { Conversation } from '@shared/schema';

interface ConversationItemProps {
  conversation: Conversation;
  onSelect: () => void;
  onAddToFavorites: () => void;
  onRemoveFromFavorites: () => void;
  onIgnore: () => void;
  onDelete: () => void;
  formatTimeAgo: (date: Date) => string;
  formatDistance: (distance?: number) => string | null;
  getActivityStatus: (lastActive: string | Date) => { status: string; color: string };
}

function ConversationItem({
  conversation,
  onSelect,
  onAddToFavorites,
  onRemoveFromFavorites,
  onIgnore,
  onDelete,
  formatTimeAgo,
  formatDistance,
  getActivityStatus
}: ConversationItemProps) {
  const activityStatus = conversation.otherUser.lastActive
    ? getActivityStatus(conversation.otherUser.lastActive)
    : null;
  const userIsBot = isBot(conversation.otherUser.username);
  const bot = botAvatar(conversation.otherUser.username);
  const hasUnread = conversation.unreadCount > 0;

  return (
    <div
      className={`flex items-center gap-3 rounded-xl border px-3 py-3 transition-colors ${
        hasUnread ? 'border-border bg-card' : 'border-transparent hover:bg-card'
      }`}
    >
      <div
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
        onClick={onSelect}
      >
        <StampAvatar
          seed={conversation.otherUser.username}
          pattern={bot?.pattern}
          color={bot?.color}
          online={!userIsBot && activityStatus?.status === 'online'}
        />
        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="flex items-baseline gap-1.5">
            <h3 className="truncate font-display text-lg leading-none text-foreground">{conversation.otherUser.username}</h3>
            {userIsBot && (
              <span className="rounded-stamp border border-primary px-1.5 py-px font-mono text-[9px] uppercase tracking-[0.1em] text-primary">
                Bot
              </span>
            )}
            <span className="flex-1" />
            <span className="whitespace-nowrap font-mono text-[10.5px] text-muted-foreground">
              {formatTimeAgo(conversation.lastMessage.createdAt!)}
            </span>
          </div>
          <p className={`mt-1 truncate text-[13.5px] ${hasUnread ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
            {conversation.lastMessage.content}
          </p>
        </div>
      </div>

      {hasUnread && (
        <span className="grid h-[22px] min-w-[22px] flex-none place-items-center rounded-full bg-primary px-[7px] font-mono text-[11px] font-semibold text-primary-foreground">
          {conversation.unreadCount}
        </span>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="Conversation options" variant="ghost" size="icon" className="flex-none text-muted-foreground hover:text-foreground">
            <MoreHorizontal className="w-4 h-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {conversation.isFavorite ? (
            <DropdownMenuItem onClick={onRemoveFromFavorites}>
              <Star className="w-4 h-4 mr-2 fill-primary text-primary" />
              Remove from favorites
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={onAddToFavorites}>
              <Star className="w-4 h-4 mr-2" />
              Add to favorites
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={onIgnore}>
            <UserX className="w-4 h-4 mr-2" />
            Ignore
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onDelete}>
            <Trash2 className="w-4 h-4 mr-2" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function ChatTab() {
  const [selectedConversation, setSelectedConversation] = useState<string | null>(null);
  const [showDeleteAlert, setShowDeleteAlert] = useState<string | null>(null);
  const [showIgnoreAlert, setShowIgnoreAlert] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<'all' | 'unread' | 'bots' | 'favorites'>('all');
  const { user, authReady } = useUser();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Check for selected user from other tabs
  useEffect(() => {
    const selectedUser = localStorage.getItem('selectedChatUser');
    if (selectedUser) {
      setSelectedConversation(selectedUser);
      localStorage.removeItem('selectedChatUser');
    }
  }, []);

  // Note: the app-wide new-message listener (invalidates conversations +
  // unread-count) lives in MainApp so it runs from any tab, not just this one.

  const { data: conversations = [], isLoading } = useQuery({
    queryKey: ['/api/conversations'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/conversations', undefined);
      return response.json() as Promise<Conversation[]>;
    },
    enabled: authReady && !!user,
    refetchInterval: 90000, // Fallback only, every 90 s: MainApp refreshes this on WebSocket messages
    // An open chat covers the list: it catches up when the chat is closed,
    // instead of reloading behind it with every message.
    subscribed: !selectedConversation,
    gcTime: Infinity,
  });

  const formatTimeAgo = (date: Date) => {
    const now = new Date();
    const diffInSeconds = Math.floor((now.getTime() - new Date(date).getTime()) / 1000);
    
    if (diffInSeconds < 60) return `${diffInSeconds}s`;
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h`;
    return `${Math.floor(diffInSeconds / 86400)}d`;
  };

  const formatDistance = (distance?: number) => {
    if (!distance) return null;
    return distance < 1 ? '< 1 km' : `${distance.toFixed(1)} km`;
  };

  const getActivityStatus = (lastActive: string | Date) => {
    const now = new Date();
    const lastActiveDate = new Date(lastActive);
    const diffInMinutes = Math.floor((now.getTime() - lastActiveDate.getTime()) / (1000 * 60));
    
    if (diffInMinutes < 1) {
      return { status: 'online', color: 'bg-success' };
    } else if (diffInMinutes <= 10) {
      return { status: 'recent', color: 'bg-warn' };
    } else {
      return { status: 'offline', color: 'bg-muted-foreground' };
    }
  };

  const handleDeleteConversation = async (userId: string) => {
    try {
      await apiRequest('DELETE', `/api/conversations/${userId}`, undefined);
      queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
      setShowDeleteAlert(null);
    } catch (error) {
      console.error('Failed to delete conversation:', error);
    }
  };

  const handleIgnoreUser = async (userId: string) => {
    try {
      await apiRequest('POST', `/api/users/ignore`, { userId });
      refreshAfterIgnore(queryClient);
      setShowIgnoreAlert(null);
      const name = conversations.find(c => c.otherUser.id === userId)?.otherUser.username ?? 'This person';
      toast({ title: 'User ignored', description: ignoredNotice(name) });
    } catch (error) {
      console.error('Failed to ignore user:', error);
      toast({ title: 'Error', description: 'Failed to ignore user. Please try again.', variant: 'destructive' });
    }
  };

  const handleAddToFavorites = async (userId: string) => {
    try {
      await apiRequest('POST', `/api/users/favorites`, { userId });
      queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
    } catch (error) {
      console.error('Failed to add to favorites:', error);
    }
  };

  const handleRemoveFromFavorites = async (userId: string) => {
    try {
      await apiRequest('DELETE', `/api/users/favorites/${userId}`, undefined);
      queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
    } catch (error) {
      console.error('Failed to remove from favorites:', error);
    }
  };

  if (selectedConversation) {
    return (
      <ChatWindow 
        userId={selectedConversation}
        onBack={() => setSelectedConversation(null)}
      />
    );
  }

  const filteredConversations = conversations.filter(conversation => {
    if (activeFilter === 'unread') {
      return conversation.unreadCount > 0;
    }
    if (activeFilter === 'bots') {
      return isBot(conversation.otherUser.username);
    }
    if (activeFilter === 'favorites') {
      return conversation.isFavorite === true;
    }
    return true; // 'all' filter
  });

  const unreadCount = conversations.filter(c => c.unreadCount > 0).length;
  const botCount = conversations.filter(c => isBot(c.otherUser.username)).length;
  const filters: { id: 'all' | 'unread' | 'bots' | 'favorites'; label: string; n?: number }[] = [
    { id: 'all', label: 'All', n: conversations.length },
    { id: 'unread', label: 'Unread', n: unreadCount },
    { id: 'bots', label: 'Bots', n: botCount },
    { id: 'favorites', label: 'Starred' },
  ];

  return (
    <div className="px-5 pt-5 pb-10">
      {/* Eyebrow header */}
      <div className="mb-3 flex items-baseline justify-between">
        <div>
          <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— private bar ——</div>
          <h2 className="mt-1 font-display text-3xl leading-none">Conversations</h2>
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">{conversations.length} open</span>
      </div>

      {/* Chat Filters */}
      <div className="mb-4 flex gap-2">
        {filters.map(f => {
          const on = activeFilter === f.id;
          return (
            <button
              key={f.id}
              onClick={() => setActiveFilter(f.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${
                on ? 'border-transparent bg-secondary text-secondary-foreground' : 'border-border text-foreground hover:border-muted-foreground'
              }`}
              data-testid={`button-filter-${f.id}`}
            >
              {f.label}
              {f.n !== undefined && f.n > 0 && (
                <span className={`font-mono text-[10px] ${on ? 'text-secondary-foreground/65' : 'text-muted-foreground'}`}>
                  {String(f.n).padStart(2, '0')}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Conversations List */}
      {isLoading ? (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-3">
              <div className="h-11 w-11 flex-none animate-pulse rounded-[10px] bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 animate-pulse rounded bg-muted" />
                <div className="h-3 w-48 animate-pulse rounded bg-muted" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredConversations.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-5 py-9 text-center">
          <div className="mx-auto mb-3.5 grid h-16 w-16 place-items-center rounded-2xl border border-dashed border-border text-muted-foreground">
            <MessageCircle className="h-7 w-7" />
          </div>
          <h3 className="mb-2 font-display text-3xl leading-none">
            {conversations.length === 0 ? 'No conversations yet.' : `No ${activeFilter} conversations.`}
          </h3>
          <p className="mx-auto max-w-[280px] text-sm text-muted-foreground">
            {conversations.length === 0
              ? "DM someone from the Active tab — or play a round of trivia with our resident bot."
              : `You don't have any ${activeFilter} conversations.`}
          </p>
          {conversations.length === 0 && (
            <Button
              variant="outline"
              className="mt-5"
              onClick={() => { window.location.hash = 'active'; }}
              data-testid="button-empty-see-nearby"
            >
              See who's nearby
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          {filteredConversations.map(conversation => (
            <ConversationItem
              key={conversation.otherUser.id}
              conversation={conversation}
              onSelect={() => setSelectedConversation(conversation.otherUser.id)}
              onAddToFavorites={() => handleAddToFavorites(conversation.otherUser.id)}
              onRemoveFromFavorites={() => handleRemoveFromFavorites(conversation.otherUser.id)}
              onIgnore={() => setShowIgnoreAlert(conversation.otherUser.id)}
              onDelete={() => setShowDeleteAlert(conversation.otherUser.id)}
              formatTimeAgo={formatTimeAgo}
              formatDistance={formatDistance}
              getActivityStatus={getActivityStatus}
            />
          ))}
        </div>
      )}

      {/* Delete Conversation Alert */}
      <AlertDialog open={!!showDeleteAlert} onOpenChange={() => setShowDeleteAlert(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Conversation</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this conversation? This action cannot be undone and all messages will be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => showDeleteAlert && handleDeleteConversation(showDeleteAlert)}
              className="bg-destructive text-destructive-foreground hover:opacity-90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Ignore User Alert */}
      <AlertDialog open={!!showIgnoreAlert} onOpenChange={() => setShowIgnoreAlert(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ignore User</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to ignore this user? You will no longer see their messages and they will not be able to message you.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => showIgnoreAlert && handleIgnoreUser(showIgnoreAlert)}
              className="bg-secondary text-secondary-foreground hover:opacity-90"
            >
              Ignore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
