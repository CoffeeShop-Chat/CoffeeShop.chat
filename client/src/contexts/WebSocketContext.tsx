import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, ReactNode } from 'react';
import { useUser } from './UserContext';
import type { Message, User } from '@shared/schema';
import { 
  getNotificationSettings, 
  playNotificationSound,
  showBrowserNotification 
} from '@/lib/notificationSound';
import { queryClient } from '@/lib/queryClient';

interface WebSocketContextType {
  socket: WebSocket | null;
  isConnected: boolean;
  connectionStatus: 'connected' | 'disconnected' | 'reconnecting' | 'failed';
  sendMessage: (receiverId: string, content: string) => void;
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
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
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

  // Reconnection constants
  const maxReconnectAttempts = 10;
  const maxMissedHeartbeats = 3;

  // Calculate exponential backoff with jitter
  const calculateBackoff = useCallback((attempt: number): number => {
    const baseDelay = Math.min(1000 * Math.pow(2, attempt), 60000); // Max 60s
    const jitter = baseDelay * 0.25 * (Math.random() - 0.5); // ±25%
    return Math.max(100, baseDelay + jitter);
  }, []);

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

        console.log('WebSocket connected (cookie-based auth)');
        setIsConnected(true);
        setConnectionStatus('connected');
        setReconnectAttempt(0); // Reset reconnect attempts on successful connection

        // Start heartbeat monitoring
        startHeartbeat(ws);
      };

      ws.onmessage = (event) => {
        if (isCleaningUp) return;

        try {
          const data = JSON.parse(event.data);

          // Handle pong - reset missed heartbeats
          if (data.type === 'pong') {
            missedHeartbeats.current = 0;
            return;
          }

          if (data.type === 'authenticated') {
            console.log('WebSocket authenticated');
          } else if (data.type === 'newMessage') {
            console.log('WebSocket received newMessage:', data.message);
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
            console.log('WebSocket received messageSent:', data.message);
            messageSentHandlersRef.current.forEach(handler => handler(data.message));
          } else if (typeof data.type === "string" && data.type.startsWith("voiceNote")) {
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

        // Attempt reconnection
        if (reconnectAttempt < maxReconnectAttempts) {
          const delay = calculateBackoff(reconnectAttempt);
          console.log(`Reconnecting in ${Math.round(delay)}ms (attempt ${reconnectAttempt + 1}/${maxReconnectAttempts})`);

          setConnectionStatus('reconnecting');
          setReconnectAttempt(prev => prev + 1);

          reconnectTimeoutRef.current = setTimeout(() => {
            if (!isCleaningUp) {
              connect();
            }
          }, delay);
        } else {
          console.error('Max reconnection attempts reached');
          setConnectionStatus('failed');
        }
      };
    };

    connect();

    return () => {
      isCleaningUp = true;
      cleanup();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setSocket(null);
    };
  }, [user, reconnectAttempt, calculateBackoff, startHeartbeat, cleanup]);

  const sendMessage = useCallback((receiverId: string, content: string) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      console.error('WebSocket not connected');
      return;
    }

    // No token needed - WebSocket is already authenticated via cookie
    socket.send(JSON.stringify({
      type: 'sendMessage',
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
