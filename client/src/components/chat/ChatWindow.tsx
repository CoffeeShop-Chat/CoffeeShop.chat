import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { ArrowLeft, Send, MoreVertical, MapPin, Trash2, UserX, Star, Flag, WifiOff } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { refreshAfterRead, refreshChatLists, setOpenChat } from '@/lib/chatLists';
import { coalesce } from '@/lib/coalesce';
import { ignoredNotice, refreshAfterIgnore } from '@/lib/ignoredPeople';
import { withoutArrived } from '@/lib/stillSending';
import { useToast } from '@/hooks/use-toast';
import { markOwnMessagesRead } from '@/lib/readReceipts';
import { useUser } from '@/contexts/UserContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { botAvatar } from '@/lib/avatar';
import { UserReportDialog } from '@/components/user-report-dialog';
import { ClickableStarRating } from '@/components/clickable-star-rating';
import { trackChatSessionStart, trackChatMessage } from '@/lib/analytics';
import { useHoldAnalyticsQuestion } from '@/lib/analyticsConsent';
import { isBot } from '@/lib/botUtils';
import { readChatHistory } from '@/lib/chatHistory';
import { chatSendRoute } from '@/lib/chatSendRoute';
import { TriviaTicket, parseTriviaQuestion, activeTriviaIndex } from '@/components/chat/TriviaTicket';
import { AddFriend } from '@/components/friends/AddFriend';
import { RemoveFriendDialog, RemoveFriendItem } from '@/components/friends/RemoveFriendDialog';
import { BadgeChip } from '@/components/badges/BadgeChip';
import { VoiceNoteMarker } from '@/components/chat/voiceNote/VoiceNoteMarker';
import { VoiceNoteComposerButton } from '@/components/chat/voiceNote/VoiceNoteComposerButton';
import { isVoiceNotesEnabled } from '@/lib/voiceNote/voiceFeature';
import { VOICE_NOTE_MESSAGE_TYPE } from '@shared/voiceNote';
import { Reply } from 'lucide-react';
import { MessageQuote } from '@/components/chat/MessageQuote';
import { ReplyBar } from '@/components/chat/ReplyBar';
import {
  HIGHLIGHT_MS, canReplyTo, localReplyPreview, quoteLabel, quoteName, quoteText, replyBarLabel, replyOf,
} from '@/lib/messageReply';
import type { Message as StoredMessage, User, UserWithInterests } from '@shared/schema';

type Message = StoredMessage & { safetyPrompt?: 'language' | 'threat' | 'boundary' };

interface ChatWindowProps {
  userId: string;
  onBack: () => void;
}

// Day separators between message groups (handoff screen-chat.jsx DayDivider).
function sameDay(a: Date | string, b: Date | string) {
  const da = new Date(a), db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}
function dayLabel(d: Date | string) {
  const date = new Date(d), now = new Date();
  if (sameDay(date, now)) return 'Today';
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (sameDay(date, yest)) return 'Yesterday';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
function DayDivider({ label }: { label: string }) {
  return (
    <div className="my-1.5 flex items-center gap-3">
      <div className="h-px flex-1 bg-border" />
      <span className="font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">{label}</span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

// Long enough for TriviaBot's two messages (the result and the next question).
const MARK_READ_DELAY_MS = 500;

export function ChatWindow({ userId, onBack }: ChatWindowProps) {
  const [messageInput, setMessageInput] = useState('');
  useEffect(() => {
    if (sessionStorage.getItem("bug-report-chat") === userId) {
      sessionStorage.removeItem("bug-report-chat");
      setMessageInput("report bug: ");
    }
  }, [userId]);
  const [newMessages, setNewMessages] = useState<(Message & { sender?: User })[]>([]);
  const [showDeleteAlert, setShowDeleteAlert] = useState(false);
  const [showIgnoreAlert, setShowIgnoreAlert] = useState(false);
  const [removingFriend, setRemovingFriend] = useState(false);
  const [showReportDialog, setShowReportDialog] = useState(false);
  const { user, authReady } = useUser();
  const [notice, setNotice] = useState('');
  const [quietAfter, setQuietAfter] = useState(0);
  const [acting, setActing] = useState(false);
  const { sendMessage, onMessage, onMessageSent, onMessagesRead, onSignal, isConnected, connectionStatus } = useWebSocket();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // The words of each typed message by its temporary id, to give them back if
  // the server refuses it.
  const typedRef = useRef(new Map<string, string>());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // Replying to one particular message: the message being answered, and the
  // original that is ringed for a moment after a click on its quote.
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  useHoldAnalyticsQuestion();
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setReplyingTo(null);
    setHighlightedId(null);
  }, [userId]);
  useEffect(() => () => {
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
  }, []);

  // Fetch conversation messages
  const { data: loadedMessages } = useQuery({
    queryKey: ['/api/messages', userId],
    queryFn: ({ signal, queryKey }) =>
      readChatHistory(userId, signal, queryClient.getQueryData(queryKey) !== undefined) as Promise<Message[]>,
    enabled: authReady && !!user && !!userId,
    // While the socket is down, replies can't arrive live: check every 10 s.
    refetchInterval: isConnected ? false : 10_000,
  });
  const conversationMessages = useMemo(() => loadedMessages ?? [], [loadedMessages]);

  // Loaded again, for example after a lost connection: a message whose
  // confirmation never came may be in the history now. Show it once.
  const loadedRef = useRef<{ userId: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!loadedMessages) return;
    const before = loadedRef.current;
    loadedRef.current = { userId, ids: new Set(loadedMessages.map(m => m.id)) };
    if (before?.userId === userId) setNewMessages(prev => withoutArrived(prev, loadedMessages, before.ids));
  }, [loadedMessages, userId]);

  // A friend request or its answer may have been missed while it was down.
  const wasConnected = useRef(isConnected);
  useEffect(() => {
    if (isConnected && !wasConnected.current) {
      void queryClient.invalidateQueries({ queryKey: ['friend-status', userId] });
    }
    wasConnected.current = isConnected;
  }, [isConnected, userId, queryClient]);

  // Get other user info from the server directly
  const { data: otherUser, refetch: refetchUser } = useQuery({
    queryKey: ['/api/users', userId],
    queryFn: async () => {
      const response = await apiRequest('GET', `/api/users/${userId}`, undefined);
      return response.json() as Promise<UserWithInterests>;
    },
    enabled: authReady && !!user && !!userId,
    staleTime: 60000, // Cache for 1 minute
  });
  const sendRoute = chatSendRoute({ isConnected, isBotChat: isBot(otherUser?.username) });
  const contact = useQuery({
    queryKey: ['/api/messages', userId, 'contact', user?.id],
    queryFn: async () => (await apiRequest('GET', `/api/messages/${userId}/contact`, undefined)).json() as Promise<{paused: boolean}>,
    enabled: authReady && !!user && !!userId && !isBot(otherUser?.username),
    refetchInterval: 30_000,
  });
  const canSend = !contact.data?.paused && sendRoute !== 'blocked';

  // Get other user's interests
  const { data: otherUserInterests = [], refetch: refetchInterests } = useQuery({
    queryKey: ['/api/users', userId, 'interests'],
    queryFn: async () => {
      const response = await apiRequest('GET', `/api/users/${userId}/interests`, undefined);
      return response.json();
    },
    enabled: authReady && !!user && !!userId,
    staleTime: 60000, // Cache for 1 minute
  });

  // Force refresh user data when component mounts or userId changes
  useEffect(() => {
    if (userId && authReady && user) {
      refetchUser();
      refetchInterests();
      // Track chat session start
      trackChatSessionStart();
    }
  }, [userId, authReady, user, refetchUser, refetchInterests]);

  // Combine conversation messages with new messages
  // A message can be in both lists (sent this session, then reloaded): show it once.
  const messages = useMemo(() => {
    const loaded = new Set(conversationMessages.map(m => m.id));
    return [...conversationMessages, ...newMessages.filter(m => !loaded.has(m.id))];
  }, [conversationMessages, newMessages]);

  const activeQuestion = useMemo(() => otherUser?.username === "TriviaBot"
    ? activeTriviaIndex(messages, userId) : -1, [messages, userId, otherUser?.username]);

  // Store userId and user.id in refs to avoid effect dependencies
  const userIdRef = useRef(userId);
  const currentUserIdRef = useRef(user?.id);
  
  useEffect(() => {
    userIdRef.current = userId;
    currentUserIdRef.current = user?.id;
  }, [userId, user?.id]);

  useEffect(() => onSignal(event => {
    if (event.type !== 'error' || event.receiverId !== userId || !event.clientId) return;
    setNewMessages(prev => prev.filter(m => m.id !== event.clientId));
    void contact.refetch();
    setNotice(event.message);
    const typed = typedRef.current.get(event.clientId);
    if (typed) setMessageInput(prev => prev || typed);
  }), [onSignal, userId]);

  // Mark this person's messages as read: one request for a burst of them (the
  // server marks the whole chat), then the list and the tab's dot follow.
  const unreadSince = useRef<number>();
  const readMarker = useMemo(() => coalesce(() => {
    const arrivedAt = unreadSince.current;
    unreadSince.current = undefined;
    apiRequest('POST', `/api/messages/${userId}/read`, undefined)
      .then(() => refreshAfterRead(queryClient, arrivedAt))
      .catch(error => console.error('Failed to mark messages as read:', error));
  }, MARK_READ_DELAY_MS), [userId, queryClient]);
  const readMarkerRef = useRef(readMarker);
  useEffect(() => {
    readMarkerRef.current = readMarker;
    // Leaving within that moment must not lose it.
    return () => readMarker.flush();
  }, [readMarker]);

  useEffect(() => {
    setOpenChat(userId);
    return () => setOpenChat(null);
  }, [userId]);

  // What arrives in a hidden tab has not been seen: it stays unread, here and on
  // the phone, until somebody looks at this tab.
  const unseenRef = useRef(false);
  useEffect(() => {
    unseenRef.current = false;
    const onLook = () => {
      if (document.hidden || !unseenRef.current) return;
      unseenRef.current = false;
      readMarkerRef.current.schedule();
    };
    document.addEventListener('visibilitychange', onLook);
    return () => document.removeEventListener('visibilitychange', onLook);
  }, [userId]);

  // Loading a chat marks it read on the server, so the tab's dot can go.
  const openedUnread = conversationMessages.some(m => m.senderId === userId && !m.isRead);
  useEffect(() => {
    if (openedUnread) refreshChatLists(queryClient);
  }, [openedUnread, userId, queryClient]);

  // A first message or answer can make it possible to rate this person (the key
  // is ClickableStarRating's). Once possible it stays so: no need to ask again.
  const askMayRate = useCallback(() => {
    const queryKey = ['/api/ratings/can-rate', userIdRef.current];
    if (queryClient.getQueryData<{ canRate?: boolean }>(queryKey)?.canRate) return;
    queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);

  // Set up WebSocket message handler
  useEffect(() => {
    if (!onMessage || !user) return;
    
    const cleanup = onMessage((newMessage) => {
      // Use refs to avoid closure issues
      const currentUserId = userIdRef.current;
      const currentCurrentUserId = currentUserIdRef.current;
      
      // Check if this message is part of current conversation
      // currentUserId is the other user we're chatting with
      // currentCurrentUserId is the logged-in user
      const isCurrentConversation = 
        (newMessage.senderId === currentUserId && newMessage.receiverId === currentCurrentUserId) ||
        (newMessage.senderId === currentCurrentUserId && newMessage.receiverId === currentUserId);
      
      if (isCurrentConversation) {
        // Always add new messages - duplicates will be handled by React keys
        setNewMessages(prev => {
          // Check if message already exists in current newMessages
          const exists = prev.some(msg => msg.id === newMessage.id);
          if (exists) return prev;
          return [...prev, newMessage];
        });
        
        // The person is viewing this chat, so an incoming message is read.
        // Using setTimeout to avoid state update during render
        if (newMessage.senderId === currentUserId) {
          // They can write to me: an earlier "Unable to send…" may be out of date.
          setNotice('');
          unreadSince.current ??= Date.now();
          if (document.hidden) unseenRef.current = true;
          else readMarkerRef.current.schedule();
          setTimeout(askMayRate, 0);
        }
      }
    });

    return cleanup;
  }, [onMessage]); // Only depend on onMessage

  // Handle message sent confirmation
  useEffect(() => {
    if (!onMessageSent || !user) return;
    
    const cleanup = onMessageSent((sentMessage) => {
      // Replace optimistic message with real message: one, as the same words
      // can be on their way twice.
      setNewMessages(prev => {
        let replaced = false;
        return prev.map(msg => {
          // If it's a temp message with same content, replace it
          if (!replaced && msg.id.startsWith('temp-') && 
              msg.senderId === sentMessage.senderId && 
              msg.receiverId === sentMessage.receiverId &&
              msg.content === sentMessage.content) {
            replaced = true;
            return { ...sentMessage, sender: user };
          }
          return msg;
        });
      });
      
      // Refresh the chat list so a brand-new (sent-only) conversation appears immediately,
      // without waiting for the recipient to reply or the 60s fallback refetch.
      refreshChatLists(queryClient, { count: false });

      askMayRate();
    });

    return cleanup;
  }, [onMessageSent, user, queryClient]);

  // The person in this chat has just read my messages: show "read" at once.
  // Messages live in two places here (the loaded history and the ones sent
  // since), so both are updated.
  useEffect(() => {
    if (!onMessagesRead || !user) return;
    return onMessagesRead((readerId) => {
      if (readerId !== userId) return;
      queryClient.setQueryData<Message[]>(['/api/messages', userId], (old) =>
        old ? markOwnMessagesRead(old, user.id) : old);
      setNewMessages((prev) => markOwnMessagesRead(prev, user.id));
    });
  }, [onMessagesRead, user, userId, queryClient]);

  // Reset new messages when switching conversations and reload messages
  useEffect(() => {
    setNewMessages([]);
    typedRef.current.clear();
    setNotice("");
    setQuietAfter(0);
    // Refetch messages when switching conversations
    queryClient.invalidateQueries({ queryKey: ['/api/messages', userId] });
  }, [userId, queryClient]);

  // Scroll to bottom when messages update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Core send: optimistic add + WebSocket send. Shared by the composer and the
  // TriviaBot ticket (tapping an answer key sends its number as a message).
  const sendContent = (content: string, { replyTo = null, typed = false }: { replyTo?: Message | null; typed?: boolean } = {}) => {
    if (!content || !canSend) return;
    setNotice('');
    const tempId = `temp-${Date.now()}`;
    if (typed) typedRef.current.set(tempId, content);

    const optimisticMessage: Message & { sender?: User } = {
      id: tempId,
      senderId: user!.id,
      receiverId: userId,
      content,
      messageType: 'text',
      audioData: null,
      audioDuration: null,
      replyToId: replyTo?.id ?? null,
      isRead: false,
      createdAt: new Date(),
      sender: user!,
      // Shown until the server's copy, with the quote it built, replaces this one.
      ...(replyTo ? { replyTo: localReplyPreview(replyTo) } : {}),
    };

    setNewMessages(prev => [...prev, optimisticMessage]);

    trackChatMessage({
      message_length: content.length,
      has_location: !!(user?.latitude || user?.city),
    });

    if (sendRoute === 'socket') {
      sendMessage(userId, content, tempId, replyTo?.id);
      return;
    }
    // Socket down, chat with a person: send through the API instead.
    apiRequest('POST', '/api/messages', { receiverId: userId, content, ...(replyTo ? { replyToId: replyTo.id } : {}) })
      .then(res => res.json() as Promise<Message>)
      .then(saved => {
        setNewMessages(prev => prev.some(m => m.id === saved.id)
          // The connection came back meanwhile and brought it already.
          ? prev.filter(m => m.id !== tempId)
          : prev.map(m => (m.id === tempId ? { ...saved, sender: user! } : m)));
        queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
      })
      .catch(error => {
        setNotice(error.message.replace(/^\d+: /, ''));
        setNewMessages(prev => prev.filter(m => m.id !== tempId));
        setMessageInput(prev => prev || content);
      });
  };

  const handleSendMessage = () => {
    const content = messageInput.trim();
    if (!content || !canSend) return;
    setMessageInput('');
    sendContent(content, { replyTo: replyingTo, typed: true });
    setReplyingTo(null);
  };

  const startReply = (message: Message) => {
    setReplyingTo(message);
    inputRef.current?.focus();
  };

  // A click on a quote: bring the original into view and ring it for a moment.
  // An original further back than the loaded history is simply not there.
  const showOriginal = (messageId: string) => {
    const row = document.getElementById(`chat-message-${messageId}`);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(messageId);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const formatTime = (date: Date) => {
    return new Date(date).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  };

  const formatDistance = (distance?: number) => {
    if (!distance) return null;
    return distance < 1 ? '< 1 km' : `${distance.toFixed(1)} km`;
  };

  const getActivityStatus = (lastActive: string | Date | null) => {
    if (!lastActive) return { status: 'offline', color: 'bg-muted-foreground' };
    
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

  const handleDeleteConversation = async () => {
    try {
      await apiRequest('DELETE', `/api/conversations/${userId}`, undefined);
      queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
      setShowDeleteAlert(false);
      onBack();
    } catch (error) {
      console.error('Failed to delete conversation:', error);
    }
  };

  const handleIgnoreUser = async () => {
    try {
      setActing(true);
      await apiRequest('POST', `/api/users/ignore`, { userId });
      refreshAfterIgnore(queryClient);
      toast({ title: 'User ignored', description: ignoredNotice(otherUser?.username ?? 'This person') });
      setShowIgnoreAlert(false);
      onBack();
    } catch {
      setNotice("Could not block this user. Please try again.");
    } finally {
      setActing(false);
    }
  };

  const handleAddToFavorites = async () => {
    try {
      await apiRequest('POST', `/api/users/favorites`, { userId });
      queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
    } catch (error) {
      console.error('Failed to add to favorites:', error);
    }
  };

  const otherIsBot = isBot(otherUser?.username);
  const cues = messages.filter(m => {
    if (m.senderId !== userId || m.receiverId !== user?.id || !m.safetyPrompt) return false;
    if (!quietAfter) return true;
    // New cues are server-authorized. Keep stale language prompts hidden
    // without suppressing future cues in a chat left open for a week.
    const elapsed = new Date(m.createdAt!).getTime() - quietAfter;
    return m.safetyPrompt === 'language' ? elapsed >= 7 * 86_400_000 : elapsed > 0;
  }).reverse();
  const prompt = cues.find(m => m.safetyPrompt === 'threat') ?? cues[0];
  const dismiss = async () => {
    setActing(true);
    try {
      await apiRequest('POST', `/api/messages/${prompt.id}/dismiss-prompt`);
      if (userIdRef.current === userId) setQuietAfter(new Date(prompt.createdAt!).getTime());
      queryClient.invalidateQueries({ queryKey: ['/api/messages', userId] });
    } catch {
      setNotice("Could not save your choice. Please try again.");
    } finally {
      setActing(false);
    }
  };
  const otherBot = otherUser ? botAvatar(otherUser.username) : null;

  // Shared interests between the current user and the other user (for the new-chat opener hint).
  const sharedInterests = useMemo(() => {
    if (otherIsBot) return [];
    const mine = new Set((user?.interests ?? []).map(i => i.toLowerCase()));
    return (otherUserInterests as string[]).filter(i => mine.has(i.toLowerCase()));
  }, [user?.interests, otherUserInterests, otherIsBot]);

  if (!user || !otherUser) {
    return <div className="flex h-full items-center justify-center text-muted-foreground">Loading chat…</div>;
  }

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col bg-background">
      {/* Chat Header */}
      <div className="flex items-center justify-between border-b border-border p-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Button aria-label="Back" variant="ghost" size="icon" className="flex-none text-muted-foreground hover:text-foreground" onClick={onBack}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <StampAvatar
            seed={otherUser.username}
            size="sm"
            pattern={otherBot?.pattern}
            color={otherBot?.color}
            online={!otherIsBot && getActivityStatus(otherUser.lastActive).status === 'online'}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-display text-xl leading-none text-foreground">{otherUser.username}</h3>
              {otherIsBot && (
                <span className="rounded-stamp border border-primary px-1.5 py-px font-mono text-[9px] uppercase tracking-[0.1em] text-primary">Bot</span>
              )}
              {!otherIsBot && (
                <BadgeChip
                  interest={otherUser.primaryBadge}
                  badgeCount={otherUser.badgeCount}
                  size="sm"
                />
              )}
            </div>
            {!contact.data?.paused && !otherIsBot && (
              <div className="mt-1.5">
                <AddFriend userId={userId} username={otherUser.username} size="sm" />
              </div>
            )}
            <div className="mt-1 space-y-1 text-xs text-muted-foreground">
              {/* Age and Gender line - Hidden for bots */}
              {/* Only what the person chose to give: an unset value is left out, not shown as "Unknown". */}
              {!isBot(otherUser.username) && (otherUser.ageRange || otherUser.gender) && (
                <div className="flex items-center space-x-1">
                  {otherUser.ageRange && <span>{otherUser.ageRange}</span>}
                  {otherUser.ageRange && otherUser.gender && <span>•</span>}
                  {otherUser.gender && <span>{otherUser.gender}</span>}
                </div>
              )}

              {/* Rating - Hidden for bots (nobody rates a bot) */}
              {!otherIsBot && (
                <div className="flex items-center">
                  <ClickableStarRating
                    userId={otherUser.id}
                    conversationPartnerId={otherUser.id}
                    currentUserId={user.id}
                    showCount={true}
                    size="sm"
                  />
                </div>
              )}

              {/* Looking for line - Hidden for bots */}
              {!isBot(otherUser.username) && otherUser.bio && (
                <div className="text-muted-foreground">{otherUser.bio}</div>
              )}

              {/* Interests tags - Hidden for bots */}
              {!isBot(otherUser.username) && otherUserInterests.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {otherUserInterests.map((interest: string, index: number) => (
                    <span
                      key={`${interest}-${index}`}
                      className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground"
                    >
                      #{interest}
                    </span>
                  ))}
                </div>
              )}

              {/* Distance info */}
              {(otherUser as any).distance && (
                <div className="mt-1 flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  <span>{formatDistance((otherUser as any).distance)}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Connection status indicator */}
        {!isConnected && (
          <div className="flex items-center gap-2 text-sm mr-2">
            {connectionStatus === 'reconnecting' && (
              <div className="flex items-center gap-1.5 text-warn-text">
                <WifiOff className="w-4 h-4 animate-pulse" />
                <span className="hidden sm:inline">Reconnecting...</span>
              </div>
            )}
            {connectionStatus === 'failed' && (
              <div className="flex items-center gap-1.5 text-destructive">
                <WifiOff className="w-4 h-4" />
                <span className="hidden sm:inline">Disconnected</span>
              </div>
            )}
            {connectionStatus === 'disconnected' && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <WifiOff className="w-4 h-4" />
                <span className="hidden sm:inline">Offline</span>
              </div>
            )}
          </div>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label="Conversation options" variant="ghost" size="icon" className="flex-none text-muted-foreground hover:text-foreground">
              <MoreVertical className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={handleAddToFavorites}>
              <Star className="w-4 h-4 mr-2" />
              Add to favorites
            </DropdownMenuItem>
            {!otherIsBot && <RemoveFriendItem userId={userId} onSelect={() => setRemovingFriend(true)} />}
            {/* Report and Ignore make no sense for the built-in bots. */}
            {!otherIsBot && (
              <DropdownMenuItem onClick={() => setShowReportDialog(true)} data-testid="menuitem-report-user">
                <Flag className="w-4 h-4 mr-2" />
                Report User
              </DropdownMenuItem>
            )}
            {!otherIsBot && (
              <DropdownMenuItem onClick={() => setShowIgnoreAlert(true)}>
                <UserX className="w-4 h-4 mr-2" />
                Ignore
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => setShowDeleteAlert(true)}>
              <Trash2 className="w-4 h-4 mr-2" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Messages Container — announce incoming messages to screen readers */}
      <div
        className="flex-1 space-y-3 overflow-y-auto p-4"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Messages"
      >
        {messages.length === 0 ? (
          <div className="py-10 text-center">
            <p className="font-display text-2xl text-foreground">Say hello to {otherUser.username}.</p>
            <p className="mx-auto mt-2 max-w-[280px] text-sm text-muted-foreground">
              {sharedInterests.length >= 2 ? (
                <>You share {sharedInterests[0]} and {sharedInterests[1]}. Try opening with an observation — or just say hi.</>
              ) : sharedInterests.length === 1 ? (
                <>You both like {sharedInterests[0]}. Try opening with an observation — or just say hi.</>
              ) : (
                <>Try opening with an observation — or just say hi.</>
              )}
            </p>
          </div>
        ) : (
          messages.map((message, idx) => {
            const isSent = message.senderId === user.id;
            const sender = (message as any).sender || (isSent ? user : otherUser);
            const trivia = !isSent && otherUser?.username === "TriviaBot" ? parseTriviaQuestion(message.content) : null;
            const prevMsg = idx > 0 ? messages[idx - 1] : null;
            const showDay = message.createdAt != null && (!prevMsg?.createdAt || !sameDay(prevMsg.createdAt, message.createdAt));
            const quoted = replyOf(message);
            const replyable = !trivia && canReplyTo(message, { botChat: otherIsBot, paused: !!contact.data?.paused });
            const ring = highlightedId === message.id ? ' ring-2 ring-primary ring-offset-2 ring-offset-background' : '';
            const replyButton = replyable && (
              <button
                type="button"
                onClick={() => startReply(message)}
                aria-label="Reply"
                data-testid="button-reply"
                className={`mb-5 grid h-8 w-8 flex-none place-items-center self-center rounded-full border border-border bg-card text-crema-text opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100`}
              >
                <Reply className="h-4 w-4" aria-hidden="true" />
              </button>
            );

            return (
              <Fragment key={message.id}>
              {showDay && <DayDivider label={dayLabel(message.createdAt!)} />}
              <div
                id={`chat-message-${message.id}`}
                className={`group flex items-end gap-2 ${isSent ? 'justify-end' : 'items-end'}`}
              >
                {isSent && replyButton}
                {!isSent && (
                  <StampAvatar
                    seed={sender.username}
                    size="sm"
                    pattern={otherBot?.pattern}
                    color={otherBot?.color}
                    className="mb-4"
                  />
                )}

                <div className={`max-w-[78%] ${isSent ? 'order-1' : ''} ${trivia ? 'w-full' : ''}`}>
                  {trivia ? (
                    <TriviaTicket data={trivia} disabled={idx !== activeQuestion} onAnswer={(n) => sendContent(String(n))} />
                  ) : message.messageType === VOICE_NOTE_MESSAGE_TYPE ? (
                    <div
                      className={`overflow-hidden rounded-2xl px-3.5 py-2.5 ${
                        isSent
                          ? 'rounded-tr-sm bg-primary text-primary-foreground'
                          : 'rounded-tl-sm border border-border bg-card text-card-foreground'
                      }`}
                    >
                      <VoiceNoteMarker outcome={message.content as any} durationSec={message.audioDuration ?? null} />
                    </div>
                  ) : (
                  <div
                    className={`overflow-hidden rounded-2xl px-3.5 py-2.5 ${
                      isSent
                        ? 'rounded-tr-sm bg-primary text-primary-foreground'
                        : 'rounded-tl-sm border border-border bg-card text-card-foreground'
                    }${ring}`}
                  >
                    {quoted && (
                      <MessageQuote
                        name={quoteName(quoted, user.id, otherUser?.username ?? '')}
                        text={quoteText(quoted)}
                        voice={quoted.kind === 'voice'}
                        sent={isSent}
                        label={quoteLabel(quoted, user.id, otherUser?.username ?? '')}
                        onClick={() => showOriginal(quoted.id)}
                      />
                    )}
                    <p className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed">
                      {message.content || '[Message failed to load]'}
                    </p>
                  </div>
                  )}
                  <p className={`mt-1 font-mono text-[10px] text-muted-foreground ${isSent ? 'mr-1 text-right' : 'ml-1'}`}>
                    {isSent && !message.id.startsWith('temp-') && (
                      <span className={message.isRead ? 'text-primary' : ''}>
                        {message.isRead ? 'read ✓✓' : 'delivered ✓'}
                        <span className="mx-1">·</span>
                      </span>
                    )}
                    {formatTime(message.createdAt!)}
                  </p>
                </div>
                {!isSent && replyButton}
              </div>
              </Fragment>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {contact.data?.paused && (
        <div role="status" className="border-t p-4 text-sm">
          <p className="font-semibold">Conversation paused</p>
          <p>Please don’t contact this person elsewhere. If you suspect they’re under 18, report the account.</p>
          <Button variant="outline" size="sm" onClick={() => setShowReportDialog(true)}>Report concern</Button>
          <Button variant="ghost" size="sm" onClick={onBack}>Close chat</Button>
        </div>
      )}
      {!contact.data?.paused && notice && <p role="alert" className="px-4 py-2 text-sm text-destructive">{notice}</p>}
      {!contact.data?.paused && !otherIsBot && prompt && (
        <div role="status" className="px-4 py-3 border-t bg-muted/40 text-sm">
          <p className="font-medium">Do you want to block {otherUser?.username}?</p>
          <p className="text-muted-foreground break-words">
            “{prompt.content.slice(0, 90)}{prompt.content.length > 90 ? '…' : ''}”
          </p>
          <p className="text-xs mt-1">Blocking removes any friendship. “No” quiets prompts here for 7 days, except for threats or insults after you ask them to stop.</p>
          <div className="flex flex-wrap gap-2 mt-2">
            <Button size="sm" disabled={acting} onClick={handleIgnoreUser}>Yes, block</Button>
            <Button size="sm" variant="outline" disabled={acting} onClick={dismiss}>No</Button>
            <Button size="sm" variant="ghost" disabled={acting} onClick={() => setShowReportDialog(true)}>Report</Button>
          </div>
        </div>
      )}
      {replyingTo && !contact.data?.paused && (
        <ReplyBar
          label={replyBarLabel(replyingTo, user.id, otherUser?.username ?? '')}
          text={quoteText(localReplyPreview(replyingTo))}
          voice={replyingTo.messageType === 'audio'}
          onCancel={() => setReplyingTo(null)}
        />
      )}
      {/* Message Input */}
      <div className="border-t border-border bg-background p-4">
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <Input
              ref={inputRef}
              disabled={!!contact.data?.paused}
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              onKeyPress={handleKeyPress}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && replyingTo) setReplyingTo(null);
              }}
              placeholder="Type a message…"
              className="rounded-full border-border bg-card"
            />
          </div>
          <Button
            onClick={handleSendMessage}
            disabled={!messageInput.trim() || !canSend}
            size="icon"
            className="flex-none rounded-full bg-primary text-primary-foreground hover:bg-crema-deep"
            title={
              contact.data?.paused ? 'Conversation paused' : !canSend
                ? connectionStatus === 'reconnecting'
                  ? 'Reconnecting to chat server...'
                  : connectionStatus === 'failed'
                  ? 'Connection failed - Refresh page'
                  : 'Not connected to chat server'
                : !messageInput.trim()
                ? 'Type a message'
                : 'Send message'
            }
          >
            <Send className="w-4 h-4" />
          </Button>
          {!contact.data?.paused && !otherIsBot && isVoiceNotesEnabled() && <VoiceNoteComposerButton toUserId={otherUser.id} />}
        </div>
        <p className="mt-2 text-center font-mono text-[10px] tracking-[0.08em] text-muted-foreground">
          be kind, this is anonymous
        </p>
      </div>

      {/* Delete Conversation Alert */}
      <AlertDialog open={showDeleteAlert} onOpenChange={setShowDeleteAlert}>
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
              onClick={handleDeleteConversation}
              className="bg-destructive text-destructive-foreground hover:opacity-90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {removingFriend && (
        <RemoveFriendDialog userId={userId} username={otherUser.username} onClose={() => setRemovingFriend(false)} />
      )}

      {/* Ignore User Alert */}
      <AlertDialog open={showIgnoreAlert} onOpenChange={setShowIgnoreAlert}>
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
              onClick={handleIgnoreUser}
              className="bg-secondary text-secondary-foreground hover:opacity-90"
            >
              Ignore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Report User Dialog */}
      {otherUser && user && (
        <UserReportDialog
          isOpen={showReportDialog}
          onClose={() => setShowReportDialog(false)}
          reportedUserId={otherUser.id}
          reportedUserName={otherUser.username}
          reporterUserId={user.id}
          key={otherUser.id}
          onBlocked={onBack}
          context="conversation"
        />
      )}
    </div>
  );
}
