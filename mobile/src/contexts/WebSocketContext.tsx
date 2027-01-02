import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  ReactNode,
} from 'react';
import {AppState} from 'react-native';
import CookieManager from '@react-native-cookies/cookies';
import {queryClient} from '@services/queryClient';
import {refreshChatLists} from '@services/chatLists';
import {refreshFriendLists, refreshFriendState} from '@services/friendState';
import {useUser} from './UserContext';
import type {Message, User} from '@shared/schema';
import {
  appIsOnScreen,
  shouldReconnectOnForeground,
} from '@utils/websocketReconnect';
import {getActiveServer} from '@services/serverStore';
import {notifySafetyReview, notifyAccountBan} from '@services/safetyReview';
import {webSocketUrl} from '@utils/serverAddress';

interface WebSocketContextType {
  socket: WebSocket | null;
  isConnected: boolean;
  connectionStatus: 'connected' | 'disconnected' | 'reconnecting' | 'failed';
  sendMessage: (receiverId: string, content: string) => void;
  onMessage: (
    callback: (message: Message & {sender: User}) => void,
  ) => () => void;
  onMessageSent: (callback: (message: Message) => void) => () => void;
  /**
   * The server says, live, that `readerId` has just read this person's
   * messages, so an open chat can show it at once.
   */
  onMessagesRead: (callback: (readerId: string) => void) => () => void;
  /** Say that this person is typing to `receiverId`, or has stopped. */
  sendTyping: (receiverId: string, active: boolean) => void;
  /** Someone this person has a conversation with is typing, or has stopped. */
  onTyping: (
    callback: (senderId: string, active: boolean) => void,
  ) => () => void;
  /**
   * Call when something has just been sent. If the live connection then stays
   * silent for `SIGN_OF_LIFE_MS`, it is replaced and the chats are loaded again.
   */
  checkConnection: () => void;
}

/**
 * The longest wait between two tries. Short while the app is on screen: a phone
 * is online again about 3 s after airplane mode, and someone is waiting. The
 * wait itself is up to an eighth longer or shorter (`calculateBackoff`).
 */
const MAX_WAIT_ON_SCREEN_MS = 4400;
const MAX_WAIT_MS = 60_000;
/** An attempt the server has not let in by then is given up. */
const CONNECT_TIMEOUT_MS = 15_000;

const WebSocketContext = createContext<WebSocketContextType | undefined>(
  undefined,
);

const CATCH_UP_INTERVAL_MS = 15_000;

/**
 * On a weak link a connection can look open while nothing comes through, and
 * iOS moves new requests to mobile data but not this connection: two bot
 * replies were 20 and 25 s late on an iPhone with poor Wi-Fi (2027-01-01).
 * The heartbeat alone notices that after 90 s.
 *
 * So after a send the connection has to show a sign of life, any frame, within
 * `SIGN_OF_LIFE_MS`. It is asked for one (a ping) only when nothing has come by
 * itself after `ASK_AFTER_MS`: the server counts every frame against a limit,
 * and a bot's reply usually comes within a second.
 */
const ASK_AFTER_MS = 1500;
const SIGN_OF_LIFE_MS = 5000;
/** A timer this much too late means the phone had paused the app meanwhile. */
const PAUSED_MS = 2000;

export function WebSocketProvider({children}: {children: ReactNode}) {
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<
    'connected' | 'disconnected' | 'reconnecting' | 'failed'
  >('disconnected');
  const {user, logout} = useUser();

  // Use refs for handlers to avoid stale closures
  const messageHandlersRef = useRef<Set<(message: any) => void>>(new Set());
  const messageSentHandlersRef = useRef<Set<(message: any) => void>>(
    new Set(),
  );
  const readHandlersRef = useRef<Set<(readerId: string) => void>>(new Set());
  const typingHandlersRef = useRef<
    Set<(senderId: string, active: boolean) => void>
  >(new Set());
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  // Backoff exponent: grows across consecutive failed reconnects (so the delay
  // climbs 1s→2s→…→60s) and resets to 0 on a fresh connect (mount / login /
  // foreground) and on a server-confirmed `authenticated`. It is NOT a give-up
  // counter — the socket retries forever so it recovers whenever the network
  // returns.
  const reconnectAttempts = useRef(0);
  // Whether this session has had a live connection before (so the next one is a
  // reconnect).
  const hasBeenConnectedRef = useRef(false);
  const caughtUpAtRef = useRef(0);
  const missedHeartbeats = useRef(0);
  const maxMissedHeartbeats = 3;
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The wait for a sign of life after a send: its one pending timer, or null.
  const checkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Gives up a connection that has gone quiet; set by the connection effect.
  const replaceRef = useRef<(ws: WebSocket) => void>(() => {});
  // Set when the server tells us the session token itself is dead
  // ('Invalid session' / 'Authentication required'). Once true, reconnecting
  // with the same stale token would just loop forever, so the onclose
  // handler stops scheduling retries and we log the user out instead. Reset
  // on every fresh connection attempt so a later legitimate login isn't
  // permanently locked out of reconnecting.
  const sessionInvalidRef = useRef(false);
  // True from the start of a connection attempt until it resolves (open /
  // close / error / no-token). Guards against two concurrent connects — e.g. a
  // foreground event landing while a reconnect is already establishing.
  const connectingRef = useRef(false);
  // Live handle to the current socket. The effect cleanup can't rely on the
  // `socket` state closure — it captures the value from when the effect ran
  // (null on the mount that later created the socket), so `.close()` never
  // fired on unmount. This ref is always the latest socket.
  const socketRef = useRef<WebSocket | null>(null);
  // Live mirror of `connectionStatus` for reading inside the AppState
  // listener, whose closure would otherwise capture a stale state value.
  const connectionStatusRef = useRef(connectionStatus);
  // Telling the server whether the app is on screen, so a message that arrives
  // while it is not also goes out as a push (server/pushPresence.ts). The
  // server listens only after it has let a connection in, and assumes "on
  // screen" for a connection that has said nothing — hence the two refs: the
  // connection that was let in, and what that connection was last told.
  const appStateRef = useRef(AppState.currentState);
  const admittedSocketRef = useRef<WebSocket | null>(null);
  const reportedOnScreenRef = useRef(true);
  const reportAppState = useCallback(() => {
    const ws = admittedSocketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const active = appIsOnScreen(appStateRef.current);
    if (active === reportedOnScreenRef.current) return;
    reportedOnScreenRef.current = active;
    ws.send(JSON.stringify({type: 'appState', active}));
  }, []);

  // Always change status through this so the ref is updated SYNCHRONOUSLY with
  // the state. A passive mirror effect lagged a task boundary, so a foreground
  // event landing between a status change and the next flush read a stale value
  // (e.g. still 'connected' right after a close scheduled a retry) and skipped
  // the immediate reconnect.
  const setStatus = useCallback(
    (s: 'connected' | 'disconnected' | 'reconnecting' | 'failed') => {
      connectionStatusRef.current = s;
      setConnectionStatus(s);
    },
    [],
  );

  /**
   * Get one server's session token from its cookies
   */
  const getSessionToken = async (server: string): Promise<string | null> => {
    try {
      const cookies = await CookieManager.get(server);
      if (cookies.sessionToken) {
        return cookies.sessionToken.value;
      }
    } catch (error) {
      console.error('Failed to get session token from cookies:', error);
    }
    return null;
  };

  /**
   * Calculate exponential backoff with jitter
   */
  const calculateBackoff = (attempt: number): number => {
    const longest = appIsOnScreen(appStateRef.current)
      ? MAX_WAIT_ON_SCREEN_MS
      : MAX_WAIT_MS;
    const baseDelay = Math.min(1000 * Math.pow(2, attempt), longest);
    const jitter = baseDelay * 0.25 * (Math.random() - 0.5); // ±12.5%
    return Math.max(100, baseDelay + jitter);
  };

  const endCheck = useCallback(() => {
    if (checkTimerRef.current) {
      clearTimeout(checkTimerRef.current);
      checkTimerRef.current = null;
    }
  }, []);

  const checkConnection = useCallback(() => {
    const ws = admittedSocketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (checkTimerRef.current) return; // one check covers a burst of sends
    const wait = (ms: number, then: () => void) => {
      const due = Date.now() + ms;
      checkTimerRef.current = setTimeout(() => {
        checkTimerRef.current = null;
        if (admittedSocketRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        // Paused meanwhile: the silence says nothing. Start again.
        if (Date.now() - due > PAUSED_MS) checkConnection();
        else then();
      }, ms);
    };
    wait(ASK_AFTER_MS, () => {
      ws.send(JSON.stringify({type: 'ping', timestamp: Date.now()}));
      wait(SIGN_OF_LIFE_MS - ASK_AFTER_MS, () => replaceRef.current(ws));
    });
  }, []);

  /**
   * Cleanup timers
   */
  const cleanup = useCallback(() => {
    endCheck();
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
    missedHeartbeats.current = 0;
  }, [endCheck]);

  /**
   * Start heartbeat monitoring
   */
  const startHeartbeat = useCallback(
    (ws: WebSocket) => {
      // Not `cleanup`: the limit on being let in goes on after the line opens.
      if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
      missedHeartbeats.current = 0;
      heartbeatIntervalRef.current = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({type: 'ping', timestamp: Date.now()}));
          missedHeartbeats.current += 1;

          if (missedHeartbeats.current >= maxMissedHeartbeats) {
            console.warn('Heartbeat timeout detected - replacing connection');
            replaceRef.current(ws);
          }
        }
      }, 30000); // Ping every 30 seconds
    },
    [],
  );

  // WebSocket connection
  useEffect(() => {
    if (!user) {
      cleanup();
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
        setSocket(null);
      }
      // Always reflect the logged-out state, even if the socket was already
      // closed by the previous effect's cleanup (which nulls socketRef).
      setIsConnected(false);
      setStatus('disconnected');
      return;
    }

    let isCleaningUp = false;

    const scheduleReconnect = () => {
      // Retry forever with exponential backoff (capped, see MAX_WAIT_MS). A chat
      // socket should keep trying so it recovers whenever the network returns —
      // there is no give-up state. Foregrounding the app cancels the pending
      // backoff and retries immediately (see the AppState listener), so a user
      // opening the app never waits out a long delay.
      const delay = calculateBackoff(reconnectAttempts.current);
      console.log(
        `Reconnecting in ${Math.round(delay)}ms (attempt ${
          reconnectAttempts.current + 1
        })`,
      );

      setStatus('reconnecting');
      reconnectAttempts.current += 1;

      reconnectTimeoutRef.current = setTimeout(() => {
        if (!isCleaningUp) {
          connectWebSocket();
        }
      }, delay);
    };

    const connectWebSocket = async () => {
      if (isCleaningUp) return;
      // Don't stack a second concurrent connection (e.g. a foreground event
      // firing while a reconnect is already establishing). Cleared on every
      // resolution below.
      if (connectingRef.current) return;
      connectingRef.current = true;

      // A fresh connection attempt starts clean — don't carry a stale
      // "session is dead" flag from a previous, now-logged-out session.
      // (The backoff exponent is intentionally NOT reset here: reconnects go
      // through this same function, so resetting it every call would flatten
      // the backoff to ~1s forever. It's reset at the fresh-connect call sites
      // — effect mount and the foreground listener — and on `authenticated`.)
      sessionInvalidRef.current = false;

      try {
        // Get session token from cookies for WebSocket authentication
        // React Native WebSocket doesn't support custom headers, so we pass token via query param
        // The address comes from the server store. This provider sits below
        // ServerProvider, which remounts it on a switch: the old server's socket
        // is closed by this effect's cleanup and a new one opens here.
        const server = getActiveServer();
        const sessionToken = await getSessionToken(server);

        // The effect may have torn down during the async cookie read; bail
        // before creating an orphan socket that nothing would ever close.
        if (isCleaningUp) {
          connectingRef.current = false;
          return;
        }

        if (!sessionToken) {
          console.warn('No session token available for WebSocket connection');
          connectingRef.current = false;
          setStatus('failed');
          return;
        }

        // Build WebSocket URL with token as query parameter
        // React Native WebSocket doesn't support custom headers, so we pass token in URL
        const wsUrl = `${webSocketUrl(server)}?token=${encodeURIComponent(sessionToken)}`;

        console.log('Connecting to WebSocket...');
        const ws = new WebSocket(wsUrl);

        // A connection that was given up may still say something, or close,
        // much later. By then another one has taken its place.
        const isCurrent = () => !isCleaningUp && socketRef.current === ws;

        ws.onopen = () => {
          if (!isCurrent()) return;
          connectingRef.current = false;

          console.log('WebSocket connected');
          setIsConnected(true);
          setStatus('connected');

          // Start heartbeat monitoring
          startHeartbeat(ws);
        };

        ws.onmessage = event => {
          if (!isCurrent()) return;
          endCheck();

          try {
            const data = JSON.parse(event.data);

            // Handle pong - reset missed heartbeats
            if (data.type === 'pong') {
              missedHeartbeats.current = 0;
              return;
            }

            if (data.type === 'authenticated') {
              console.log('WebSocket authenticated');
              // Reset the backoff exponent on a real, server-confirmed
              // handshake — not on the raw socket `onopen`, which fires before
              // the server's async auth check runs. This way a connection that
              // opens but never authenticates keeps its backoff growing, while
              // an established connection that later drops and reconnects starts
              // its next backoff fresh from ~1s.
              reconnectAttempts.current = 0;
              // Messages sent while the connection was down were never handed
              // to the open chat. The first connection has nothing to catch up on.
              // At most once in 15 s, or a connection that keeps dropping would
              // use up the account's requests.
              const now = Date.now();
              if (
                hasBeenConnectedRef.current &&
                now - caughtUpAtRef.current >= CATCH_UP_INTERVAL_MS
              ) {
                caughtUpAtRef.current = now;
                queryClient.invalidateQueries({queryKey: ['messages']});
                refreshChatLists(queryClient);
                refreshFriendLists(queryClient);
              }
              hasBeenConnectedRef.current = true;
              // A fresh connection: the server takes it as on screen.
              admittedSocketRef.current = ws;
              reportedOnScreenRef.current = true;
              reportAppState();
            } else if (data.type === 'newMessage') {
              console.log('WebSocket received newMessage');
              // Notify all message handlers
              messageHandlersRef.current.forEach(handler =>
                handler(data.message),
              );
            } else if (data.type === 'messageSent') {
              console.log('WebSocket received messageSent');
              // Notify all message sent handlers
              messageSentHandlersRef.current.forEach(handler =>
                handler(data.message),
              );
            } else if (data.type === 'typing') {
              if (typeof data.senderId === 'string' && data.senderId) {
                typingHandlersRef.current.forEach(handler =>
                  handler(data.senderId, data.active !== false),
                );
              }
            } else if (data.type === 'messagesRead') {
              if (typeof data.readerId === 'string' && data.readerId) {
                readHandlersRef.current.forEach(handler =>
                  handler(data.readerId),
                );
              }
            } else if (data.type === 'friendsChanged') {
              // A request came, was accepted or was withdrawn.
              if (typeof data.userId === 'string' && data.userId) {
                refreshFriendState(queryClient, data.userId);
              }
            } else if (data.type === 'error' && data.code === 'SAFETY_REVIEW') {
              sessionInvalidRef.current = true;
              notifySafetyReview(server, data.message);
            } else if (data.type === 'error') {
              if (
                data.message === 'Invalid session' ||
                data.message === 'Authentication required'
              ) {
                // Terminal auth failure — the server has already closed (or
                // is about to close) the connection with this token, and it
                // will never succeed on retry. Mark the session dead so the
                // reconnect scheduler backs off, and log the user out so the
                // app routes to the Auth/Welcome stack instead of looping.
                sessionInvalidRef.current = true;
                console.log('WS session invalid — logging out:', data.message);
                logout();
              } else {
                // Any other error frame (rate limit, oversized message,
                // malformed content, etc.) arrives on a still-live
                // connection — unexpected, still worth an error log.
                console.error('WebSocket error from server:', data.message);
              }
            }
          } catch (error) {
            console.error('WebSocket message parse error:', error);
          }
        };

        ws.onclose = event => {
          if (!isCurrent()) return;
          connectingRef.current = false;

          console.log('WebSocket disconnected:', event.code, event.reason);
          setIsConnected(false);
          cleanup();

          if (sessionInvalidRef.current) {
            // Already logging out — reconnecting would just resend the same
            // dead token and loop forever. Stop here; the `!user` branch at
            // the top of this effect takes it from here once logout()
            // clears the user.
            console.log('WS session invalid — not scheduling reconnect');
            setStatus('disconnected');
            return;
          }

          // 1008 (policy violation) is the server deliberately and permanently
          // rejecting this connection — a bad/expired token or a ban
          // (server/routes.ts closes all three terminal cases with 1008). The
          // auth cases are already handled above via sessionInvalidRef; this
          // catches the ban path, whose error frame isn't one of the two auth
          // strings. Retrying a permanent rejection forever would just hammer
          // the server, so stop (the old attempt cap used to bound this).
          if (event.code === 1008) {
            if (event.reason === 'Account banned') notifyAccountBan(server);
            console.log(
              'WS closed by server policy — not reconnecting:',
              event.reason,
            );
            setStatus('disconnected');
            return;
          }

          scheduleReconnect();
        };

        ws.onerror = error => {
          if (!isCurrent()) return;
          // Transient socket errors are expected (reconnect handles recovery);
          // log quietly instead of feeding dev LogBox error chips.
          console.log('WebSocket error (transient):', error);
        };

        socketRef.current = ws;
        setSocket(ws);

        // Nothing else ends an attempt that hangs: Android waits without limit
        // for the server's answer once the line is open.
        connectTimerRef.current = setTimeout(() => {
          connectTimerRef.current = null;
          if (!isCurrent() || admittedSocketRef.current === ws) return;
          console.log('No answer to the connection attempt, trying again');
          socketRef.current = null;
          connectingRef.current = false;
          cleanup();
          setIsConnected(false);
          try {
            ws.close();
          } catch {
            // Never opened.
          }
          scheduleReconnect();
        }, CONNECT_TIMEOUT_MS);
      } catch (error) {
        console.error('Failed to connect WebSocket:', error);
        connectingRef.current = false;
        setStatus('failed');
      }
    };

    // Do not wait for the old connection to close: on a dead link the closing
    // handshake never completes, and `onclose` would come much later.
    replaceRef.current = ws => {
      if (isCleaningUp || socketRef.current !== ws) return;
      console.log('Live connection has gone quiet, replacing it');
      socketRef.current = null;
      admittedSocketRef.current = null;
      cleanup();
      setIsConnected(false);
      setStatus('reconnecting');
      try {
        ws.close();
      } catch {
        // Already closing.
      }
      // Ordinary requests may still get through, so what was missed is loaded
      // now; `authenticated` loads once more what comes in until then.
      queryClient.invalidateQueries({queryKey: ['messages']});
      refreshChatLists(queryClient);
      reconnectAttempts.current = 0;
      connectWebSocket();
    };

    // Fresh connection intent — start the backoff exponent from zero so the
    // first retry (if this attempt fails) waits ~1s, not a delay inherited from
    // a previous outage. Clear any stale in-flight flag left by a torn-down
    // previous effect run (the ref persists across effect re-runs).
    reconnectAttempts.current = 0;
    connectingRef.current = false;
    connectWebSocket();

    // Reconnect immediately on foreground. The socket retries forever with
    // backoff, so after an outage it sits in 'reconnecting' (or 'failed' if the
    // first connect couldn't get a token) with a delay of up to 60s pending.
    // Returning to the foreground is a strong "connectivity may be back" signal,
    // so cancel that pending backoff and retry now — but not when we're already
    // connected or the session is known-invalid (that path logs out).
    const appStateSub = AppState.addEventListener('change', nextState => {
      if (isCleaningUp) return;
      appStateRef.current = nextState;
      reportAppState();
      if (
        // An attempt under way goes on, with its time limit.
        !connectingRef.current &&
        shouldReconnectOnForeground({
          appState: nextState,
          connectionStatus: connectionStatusRef.current,
          sessionInvalid: sessionInvalidRef.current,
        })
      ) {
        console.log('App foregrounded — reconnecting WebSocket now');
        // Cancel the pending backoff timer so the timer-driven retry and this
        // immediate one can't both fire (two sockets), and reset the exponent
        // for a fresh attempt. A second 'active' landing during the async
        // connect is blocked by connectingRef inside connectWebSocket.
        cleanup();
        reconnectAttempts.current = 0;
        setStatus('reconnecting');
        connectWebSocket();
      }
    });

    return () => {
      isCleaningUp = true;
      appStateSub.remove();
      cleanup();
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
        setSocket(null);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const sendMessage = useCallback(
    (receiverId: string, content: string) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        console.error('WebSocket not connected');
        return;
      }

      socket.send(
        JSON.stringify({
          type: 'sendMessage',
          receiverId,
          content,
        }),
      );
    },
    [socket],
  );

  const onMessage = useCallback(
    (callback: (message: Message & {sender: User}) => void) => {
      messageHandlersRef.current.add(callback);

      return () => {
        messageHandlersRef.current.delete(callback);
      };
    },
    [],
  );

  const onMessageSent = useCallback((callback: (message: Message) => void) => {
    messageSentHandlersRef.current.add(callback);

    return () => {
      messageSentHandlersRef.current.delete(callback);
    };
  }, []);

  // Only over a connection the server has let in: before that it is not
  // listening, and the frame would be lost anyway.
  const sendTyping = useCallback((receiverId: string, active: boolean) => {
    const ws = admittedSocketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({type: 'typing', receiverId, active}));
  }, []);

  const onTyping = useCallback(
    (callback: (senderId: string, active: boolean) => void) => {
      typingHandlersRef.current.add(callback);

      return () => {
        typingHandlersRef.current.delete(callback);
      };
    },
    [],
  );

  const onMessagesRead = useCallback((callback: (readerId: string) => void) => {
    readHandlersRef.current.add(callback);

    return () => {
      readHandlersRef.current.delete(callback);
    };
  }, []);

  return (
    <WebSocketContext.Provider
      value={{
        socket,
        isConnected,
        connectionStatus,
        sendMessage,
        onMessage,
        onMessageSent,
        onMessagesRead,
        sendTyping,
        onTyping,
        checkConnection,
      }}>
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

export default WebSocketContext;
