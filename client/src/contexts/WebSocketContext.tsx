import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, ReactNode } from 'react';
import { useUser } from './UserContext';
import type { Message, User } from '@shared/schema';
import { 
  getNotificationSettings, 
  playNotificationSound,
  showBrowserNotification 
} from '@/lib/notificationSound';
import { queryClient } from '@/lib/queryClient';
import { reconnectDelayMs } from '@/lib/reconnectBackoff';
import { isInFront, refreshAfterRead } from '@/lib/chatLists';

// This page among the person's devices and tabs: when it connects again, the
// server drops its earlier connection and no other (server/liveConnections.ts).
const tabName = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
/** The server's word for "too many are open, and this was the oldest". */
const CLOSE_TOO_MANY = 4001;
/** Every frame counts towards 30 a minute, messages included. */
const SCREEN_REPORT_GAP_MS = 10_000;

interface WebSocketContextType {
  socket: WebSocket | null;
  isConnected: boolean;
  connectionStatus: 'connected' | 'disconnected' | 'reconnecting' | 'failed';
  sendMessage: (receiverId: string, content: string, clientId?: string, replyToId?: string | null) => void;
  onMessage: (callback: (message: Message & { sender: User }) => void) => () => void;
  onMessageSent: (callback: (message: Message) => void) => () => void;
  /** The server says, live, that `readerId` has just read this person's messages. */
  onMessagesRead: (callback: (readerId: string) => void) => () => void;
  sendSignal: (payload: Record<string, unknown>) => void;
  onSignal: (callback: (data: any) => void) => () => void;
}

const WebSocketContext = createContext<WebSocketContextType | undefined>(undefined);

export function WebSocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'disconnected' | 'reconnecting' | 'failed'>('disconnected');
  // A ref, not state: changing it must never re-run the connect effect.
  // As state it did — each failed attempt reconnected at once (skipping the
  // backoff), and a successful one closed its own healthy socket (2026-12-16).
  const reconnectAttemptRef = useRef(0);
  const { user } = useUser();
  const [messageHandlers, setMessageHandlers] = useState<Set<(message: any) => void>>(new Set());
  const [messageSentHandlers, setMessageSentHandlers] = useState<Set<(message: any) => void>>(new Set());
  const [signalHandlers, setSignalHandlers] = useState<Set<(data: any) => void>>(new Set());

  // Use refs for handlers to avoid stale closures
  const messageHandlersRef = useRef<Set<(message: any) => void>>(new Set());
  const messageSentHandlersRef = useRef<Set<(message: any) => void>>(new Set());
  // A ref, not state: subscribing must not re-render every consumer of this context.
  const readHandlersRef = useRef<Set<(readerId: string) => void>>(new Set());
  const signalHandlersRef = useRef<Set<(data: any) => void>>(new Set());

  // Refs for reconnection logic
  const reconnectTimeoutRef = useRef<NodeJS.Timeout>();
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    messageHandlersRef.current = messageHandlers;
  }, [messageHandlers]);

  useEffect(() => {
    messageSentHandlersRef.current = messageSentHandlers;
  }, [messageSentHandlers]);

  useEffect(() => {
    signalHandlersRef.current = signalHandlers;
  }, [signalHandlers]);

  // Exponential backoff with wide jitter, so a server restart is not followed
  // by every browser reconnecting in the same second (see reconnectBackoff.ts).
  const calculateBackoff = useCallback((attempt: number): number => reconnectDelayMs(attempt), []);

  // Cleanup timers and intervals
  const cleanup = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = undefined;
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setIsConnected(false);
      setConnectionStatus('disconnected');
      cleanup();
      if (socket) {
        socket.close();
        setSocket(null);
      }
      return;
    }

    let stopTimers = () => {};
    let checkOnResume = () => {};
    let reportScreen = () => {};
    // Given up until somebody looks at this tab again.
    let parked = false;
    let endedTimer: ReturnType<typeof setTimeout> | undefined;
    // The connection was lost for a while. Loading a chat marks it read, so a
    // hidden tab waits until somebody looks.
    let missed = false;
    const catchUp = () => {
      if (!missed || document.hidden) return;
      missed = false;
      void queryClient.invalidateQueries({ queryKey: ['/api/messages'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/messages/unread/count'] });
    };
    let isCleaningUp = false;

    const connect = () => {
      if (isCleaningUp) return;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws?heartbeat=1&tab=${tabName}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      setSocket(ws);

      const current = () => !isCleaningUp && wsRef.current === ws;
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      let missedPongs = 0;
      let watchSilence = false;
      let lastFrame = Date.now();
      // The phone stays silent while this page is in front of someone. The
      // server takes a new connection as that, so only a change is told.
      let onScreen = true;
      let reportedAt = -Infinity;
      let reportTimer: ReturnType<typeof setTimeout> | undefined;
      stopTimers = () => {
        clearInterval(pingTimer);
        clearTimeout(deadline);
        clearTimeout(reportTimer);
        checkOnResume = () => {};
        reportScreen = () => {};
      };

      // The browser may take a minute to finish closing a broken TCP path.
      // Retire this generation first, so late events cannot affect its successor.
      const retire = () => {
        if (!current()) return;
        stopTimers();
        wsRef.current = null;
        setSocket(null);
        setIsConnected(false);
        ws.close();
        scheduleReconnect(watchSilence);
      };
      const checkSilence = () => {
        if (!current() || !watchSilence || document.hidden) return;
        clearTimeout(deadline);
        const left = 6000 - (Date.now() - lastFrame);
        if (left <= 0) retire();
        else deadline = setTimeout(checkSilence, left);
      };

      // Bound an upgrade or authentication that never finishes.
      deadline = setTimeout(retire, 15_000);
      ws.onopen = () => {
        if (!current()) return;
        // Retain the old rate-limited ping and safety checks for every client.
        pingTimer = setInterval(() => {
          if (!current() || ws.readyState !== WebSocket.OPEN) return;
          ws.send(JSON.stringify({ type: 'ping', timestamp: Date.now() }));
          if (++missedPongs >= 3) retire();
        }, 30_000);
      };

      ws.onmessage = (event) => {
        if (!current()) return;
        lastFrame = Date.now();

        try {
          const data = JSON.parse(event.data);

          if (data.type === "error" && data.code === "SAFETY_REVIEW") {
            window.dispatchEvent(new Event("account-safety-review"));
          }
          // Handle pong - reset missed heartbeats
          if (data.type === 'heartbeat') return;
          if (data.type === 'pong') {
            missedPongs = 0;
            return;
          }

          if (data.type === 'authenticated') {
            if (data.userId !== user.id) return;
            clearTimeout(deadline);
            // Older servers don't advertise these application-level frames.
            watchSilence = data.heartbeat === true;
            checkOnResume = checkSilence;
            checkSilence();
            reportScreen = () => {
              clearTimeout(reportTimer);
              if (!current() || ws.readyState !== WebSocket.OPEN || onScreen === !document.hidden) return;
              const wait = reportedAt + SCREEN_REPORT_GAP_MS - Date.now();
              if (wait > 0) {
                reportTimer = setTimeout(reportScreen, wait);
                return;
              }
              onScreen = !document.hidden;
              reportedAt = Date.now();
              ws.send(JSON.stringify({ type: 'appState', active: onScreen }));
            };
            reportScreen();
            const recovering = reconnectAttemptRef.current > 0;
            reconnectAttemptRef.current = 0;
            setIsConnected(true);
            setConnectionStatus('connected');
            // Even a short outage can miss a message between fallback polls.
            // Refresh active views and mark inactive histories stale.
            if (recovering) missed = true;
            catchUp();
          } else if (data.type === 'newMessage') {
            console.log('Number of message handlers:', messageHandlersRef.current.size);

            // Get notification settings
            const settings = getNotificationSettings();
            // Written by this person on another device: shown, not announced.
            const own = data.message.senderId === user.id;

            // Play sound notification if enabled
            if (settings.soundEnabled && !own) {
              playNotificationSound();
            }

            // Show browser notification if enabled
            if (settings.pushEnabled && !own) {
              const message = data.message;
              showBrowserNotification(
                `New message from ${message.sender?.username || 'Unknown'}`,
                {
                  body: message.content ? (message.content.substring(0, 100) + (message.content.length > 100 ? '...' : '')) : 'New message',
                  icon: message.sender?.avatarUrl || '/icon.png',
                  tag: `message-${message.id}`,
                  requireInteraction: false,
                  silent: settings.soundEnabled
                }
              );
            }

            messageHandlersRef.current.forEach(handler => handler(data.message));
          } else if (data.type === 'messageSent') {
            messageSentHandlersRef.current.forEach(handler => handler(data.message));
          } else if (data.type === 'messagesRead') {
            if (typeof data.readerId === 'string' && data.readerId) {
              readHandlersRef.current.forEach(handler => handler(data.readerId));
            }
          } else if (data.type === 'conversationRead') {
            // Read on another device of this person: the unread dot can go. A
            // chat in front of them here is marked read by this page.
            if (!isInFront(data.userId)) refreshAfterRead(queryClient);
          } else if (data.type === 'friendsChanged') {
            // A request came, was accepted or was withdrawn: read it again.
            void queryClient.invalidateQueries({ queryKey: ['friend-status', data.userId] });
            void queryClient.invalidateQueries({ queryKey: ['friends'] });
            void queryClient.invalidateQueries({ queryKey: ['friend-requests'] });
          } else if ((data.type === "error" && data.clientId) || (typeof data.type === "string" && data.type.startsWith("voiceNote"))) {
            signalHandlersRef.current.forEach((handler) => handler(data));
          } else if (data.type === 'duelChallenge' || data.type === 'duelComplete') {
            // Real-time duel updates: refresh the Duels list + the tab's pending
            // badge (mirrors how newMessage refreshes the Chat unread count).
            queryClient.invalidateQueries({ queryKey: ['/api/duels'] });
            queryClient.invalidateQueries({ queryKey: ['/api/duels/pending-count'] });
            if (data.type === 'duelChallenge') {
              const settings = getNotificationSettings();
              if (settings.soundEnabled) playNotificationSound();
              if (settings.pushEnabled) {
                showBrowserNotification(`${data.from || 'Someone'} challenged you to a duel!`, {
                  body: 'Open the Duels tab to play your turn.',
                  tag: `duel-${data.duelId}`,
                  requireInteraction: false,
                  silent: settings.soundEnabled,
                });
              }
            }
          }
        } catch (error) {
          console.error('WebSocket message parse error:', error);
        }
      };

      ws.onerror = (error) => {
        if (!current()) return;
        console.error('WebSocket error:', error);
      };

      ws.onclose = (event) => {
        if (!current()) return;
        stopTimers();
        wsRef.current = null;
        setSocket(null);

        console.log('WebSocket closed', event.code, event.reason);
        setIsConnected(false);
        cleanup();
        if (event.code === 1008 && event.reason === "Account banned") {
          window.dispatchEvent(new Event("account-banned"));
          setConnectionStatus("failed");
          return;
        }
        if (event.code === 1008 && event.reason === "Safety review") {
          setConnectionStatus('failed');
          return;
        }
        // No new connection will be let in. Any request now answers 401, and
        // that signs this page out; not at once, because it may be signing out.
        if (event.code === 1008 && event.reason === "Session ended") {
          setConnectionStatus('disconnected');
          endedTimer = setTimeout(() => {
            void queryClient.invalidateQueries({ queryKey: ['/api/messages/unread/count'] });
          }, 2000);
          return;
        }
        // Connecting again at once would push out the next tab, and so on.
        if (event.code === CLOSE_TOO_MANY) {
          setConnectionStatus('disconnected');
          parked = true;
          return;
        }

        scheduleReconnect();
      };
    };

    const scheduleReconnect = (silent = false) => {
      if (isCleaningUp) return;
      const attempt = reconnectAttemptRef.current;
      // Silent connections have already waited six seconds. Spread the first
      // replacement over another second, then use the normal retry backoff.
      const delay = silent && attempt === 0 ? Math.random() * 1000 : calculateBackoff(attempt);
      console.log(`Reconnecting in ${Math.round(delay)}ms (attempt ${attempt + 1})`);
      setConnectionStatus('reconnecting');
      reconnectAttemptRef.current = attempt + 1;
      reconnectTimeoutRef.current = setTimeout(() => {
        reconnectTimeoutRef.current = undefined;
        if (!isCleaningUp) connect();
      }, delay);
    };

    // Back online, or back to this tab, while waiting to retry: try now.
    const retryNow = () => {
      if (isCleaningUp || !reconnectTimeoutRef.current) return;
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = undefined;
      connect();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        if (parked) {
          parked = false;
          connect();
        }
        retryNow();
        checkOnResume();
        catchUp();
      }
      reportScreen();
    };
    window.addEventListener('online', retryNow);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);

    connect();

    return () => {
      isCleaningUp = true;
      stopTimers();
      clearTimeout(endedTimer);
      setIsConnected(false);
      window.removeEventListener('online', retryNow);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      cleanup();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setSocket(null);
    };
  }, [user, calculateBackoff, cleanup]);

  const sendMessage = useCallback((receiverId: string, content: string, clientId?: string, replyToId?: string | null) => {
    if (!isConnected || !socket || socket !== wsRef.current || socket.readyState !== WebSocket.OPEN) {
      console.error('WebSocket not connected');
      return;
    }

    // No token needed - WebSocket is already authenticated via cookie
    socket.send(JSON.stringify({
      type: 'sendMessage',
      clientId,
      receiverId,
      content,
      // The id of the message being answered; the server builds the quote.
      ...(replyToId ? { replyToId } : {}),
    }));
  }, [isConnected, socket]);

  const onMessage = useCallback((callback: (message: Message & { sender: User }) => void) => {
    setMessageHandlers(prev => {
      const newSet = new Set(prev);
      newSet.add(callback);
      return newSet;
    });
    
    return () => {
      setMessageHandlers(prev => {
        const newSet = new Set(prev);
        newSet.delete(callback);
        return newSet;
      });
    };
  }, []);

  const onMessageSent = useCallback((callback: (message: Message) => void) => {
    setMessageSentHandlers(prev => {
      const newSet = new Set(prev);
      newSet.add(callback);
      return newSet;
    });

    return () => {
      setMessageSentHandlers(prev => {
        const newSet = new Set(prev);
        newSet.delete(callback);
        return newSet;
      });
    };
  }, []);

  const sendSignal = useCallback((payload: Record<string, unknown>) => {
    if (!isConnected || !socket || socket !== wsRef.current || socket.readyState !== WebSocket.OPEN) {
      console.error('WebSocket not connected');
      return;
    }
    socket.send(JSON.stringify(payload));
  }, [isConnected, socket]);

  const onSignal = useCallback((callback: (data: any) => void) => {
    setSignalHandlers((prev) => new Set(prev).add(callback));
    return () => setSignalHandlers((prev) => { const n = new Set(prev); n.delete(callback); return n; });
  }, []);

  const onMessagesRead = useCallback((callback: (readerId: string) => void) => {
    readHandlersRef.current.add(callback);
    return () => { readHandlersRef.current.delete(callback); };
  }, []);

  const value = useMemo(() => ({
    socket,
    isConnected,
    connectionStatus,
    sendMessage,
    onMessage,
    onMessageSent,
    onMessagesRead,
    sendSignal,
    onSignal,
  }), [socket, isConnected, connectionStatus, sendMessage, onMessage, onMessageSent, onMessagesRead, sendSignal, onSignal]);

  return (
    <WebSocketContext.Provider value={value}>
      {children}
    </WebSocketContext.Provider>
  );
}

export function useWebSocket() {
  const context = useContext(WebSocketContext);
  if (context === undefined) {
    throw new Error('useWebSocket must be used within a WebSocketProvider');
  }
  return context;
}
