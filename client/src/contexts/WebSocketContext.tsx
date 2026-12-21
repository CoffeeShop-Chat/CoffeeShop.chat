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

interface WebSocketContextType {
  socket: WebSocket | null;
  isConnected: boolean;
  connectionStatus: 'connected' | 'disconnected' | 'reconnecting' | 'failed';
  sendMessage: (receiverId: string, content: string, clientId?: string) => void;
  onMessage: (callback: (message: Message & { sender: User }) => void) => () => void;
  onMessageSent: (callback: (message: Message) => void) => () => void;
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
  const signalHandlersRef = useRef<Set<(data: any) => void>>(new Set());

  // Refs for reconnection logic
  const reconnectTimeoutRef = useRef<NodeJS.Timeout>();
  const heartbeatIntervalRef = useRef<NodeJS.Timeout>();
  const missedHeartbeats = useRef(0);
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

  // No give-up limit: the backoff caps at 60 s, so a long outage costs one
  // attempt a minute, and the page recovers by itself when the server is back.
  const maxMissedHeartbeats = 3;

  // Exponential backoff with wide jitter, so a server restart is not followed
  // by every browser reconnecting in the same second (see reconnectBackoff.ts).
  const calculateBackoff = useCallback((attempt: number): number => reconnectDelayMs(attempt), []);

  // Cleanup timers and intervals
  const cleanup = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = undefined;
    }
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = undefined;
    }
    missedHeartbeats.current = 0;
  }, []);

  // Start heartbeat monitoring
  const startHeartbeat = useCallback((ws: WebSocket) => {
    cleanup();
    heartbeatIntervalRef.current = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping', timestamp: Date.now() }));
        missedHeartbeats.current += 1;

        if (missedHeartbeats.current >= maxMissedHeartbeats) {
          console.warn('Heartbeat timeout detected - closing connection');
          ws.close();
        }
      }
    }, 30000); // Ping every 30 seconds
  }, [cleanup]);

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

    let ws: WebSocket;
    let isCleaningUp = false;

    const connect = () => {
      if (isCleaningUp) return;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws`;

      ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      setSocket(ws);

      ws.onopen = () => {
        if (isCleaningUp) return;

        // Keep HTTP fallback active until the server accepts the session.
        startHeartbeat(ws);
      };

      ws.onmessage = (event) => {
        if (isCleaningUp) return;

        try {
          const data = JSON.parse(event.data);

          if (data.type === "error" && data.code === "SAFETY_REVIEW") {
            window.dispatchEvent(new Event("account-safety-review"));
          }
          // Handle pong - reset missed heartbeats
          if (data.type === 'pong') {
            missedHeartbeats.current = 0;
            return;
          }

          if (data.type === 'authenticated') {
            if (data.userId !== user.id) return;
            const recovering = reconnectAttemptRef.current > 0;
            reconnectAttemptRef.current = 0;
            setIsConnected(true);
            setConnectionStatus('connected');
            // Even a short outage can miss a message between fallback polls.
            // Refresh active views and mark inactive histories stale.
            if (recovering) {
              void queryClient.invalidateQueries({ queryKey: ['/api/messages'] });
              void queryClient.invalidateQueries({ queryKey: ['/api/conversations'] });
              void queryClient.invalidateQueries({ queryKey: ['/api/messages/unread/count'] });
            }
          } else if (data.type === 'newMessage') {
            console.log('Number of message handlers:', messageHandlersRef.current.size);

            // Get notification settings
            const settings = getNotificationSettings();

            // Play sound notification if enabled
            if (settings.soundEnabled) {
              playNotificationSound();
            }

            // Show browser notification if enabled
            if (settings.pushEnabled) {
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
        if (isCleaningUp) return;
        console.error('WebSocket error:', error);
      };

      ws.onclose = (event) => {
        if (isCleaningUp) return;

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

        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (isCleaningUp) return;
      const attempt = reconnectAttemptRef.current;
      const delay = calculateBackoff(attempt);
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
      if (document.visibilityState === 'visible') retryNow();
    };
    window.addEventListener('online', retryNow);
    document.addEventListener('visibilitychange', onVisible);

    connect();

    return () => {
      isCleaningUp = true;
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', onVisible);
      cleanup();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setSocket(null);
    };
  }, [user, calculateBackoff, startHeartbeat, cleanup]);

  const sendMessage = useCallback((receiverId: string, content: string, clientId?: string) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      console.error('WebSocket not connected');
      return;
    }

    // No token needed - WebSocket is already authenticated via cookie
    socket.send(JSON.stringify({
      type: 'sendMessage',
      clientId,
      receiverId,
      content
    }));
  }, [socket]);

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
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      console.error('WebSocket not connected');
      return;
    }
    socket.send(JSON.stringify(payload));
  }, [socket]);

  const onSignal = useCallback((callback: (data: any) => void) => {
    setSignalHandlers((prev) => new Set(prev).add(callback));
    return () => setSignalHandlers((prev) => { const n = new Set(prev); n.delete(callback); return n; });
  }, []);

  const value = useMemo(() => ({
    socket,
    isConnected,
    connectionStatus,
    sendMessage,
    onMessage,
    onMessageSent,
    sendSignal,
    onSignal,
  }), [socket, isConnected, connectionStatus, sendMessage, onMessage, onMessageSent, sendSignal, onSignal]);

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
