import React, {useState, useEffect, useRef, useCallback, useMemo} from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  View,
  StyleSheet,
  FlatList,
  KeyboardAvoidingView,
  Alert,
} from 'react-native';
import {Appbar, ActivityIndicator, Button, Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {withStillSending} from '@utils/stillSending';
import {KEYBOARD_BEHAVIOR} from '@utils/keyboardBehavior';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {useRoute, useNavigation, RouteProp} from '@react-navigation/native';
import type {Message} from '../../types/schema';
import apiClient from '@services/apiClient';
import {refreshAfterIgnore} from '@services/afterIgnore';
import {refreshChatLists} from '@services/chatLists';
import {coalesce} from '@utils/coalesce';
import {duelInDuelsTab} from '@navigation/duelRoute';
import {followEnd} from '@utils/followEnd';
import {
  CHAT_PAGE,
  SERVER_HISTORY_LIMIT,
  addedSince,
  afterMessagesChanged,
  earlierState,
  showEarlier,
  shownMessages,
} from '@utils/chatWindow';
import {EarlierMessages} from '@components/EarlierMessages';
import {NewMessagesBelow} from '@components/NewMessagesBelow';
import {UserReportDialog} from '@components/UserReportDialog';
import {useWebSocket} from '@contexts/WebSocketContext'; // For receiving messages
import {useUser} from '@contexts/UserContext';
import {MessageBubble} from '@components/MessageBubble';
import {MessageInput} from '@components/MessageInput';
import {TypingIndicator} from '@components/TypingIndicator';
import {RateUserDialog} from '@components/RateUserDialog';
import {RemoveFriendDialog} from '@components/RemoveFriendDialog';
import {friendStatusQuery} from '@services/friendsApi';
import {ChatPersonHeader} from '@components/ChatPersonHeader';
import {ChatIntroCard} from '@components/ChatIntroCard';
import {UserActionsMenu} from '@components/UserActionsMenu';
import {AddFriend} from '@components/AddFriend';
import {MatchPercentage} from '@components/MatchPercentage';
import {personCardApi} from '@services/personCardApi';
import {duelApi} from '@services/duelApi';
import {ratingText} from '@utils/chatPerson';
import {TriviaTicket} from '@components/TriviaTicket';
import {isBot, isTriviaBot} from '@utils/botUtils';
import {activeTriviaIndex, parseTriviaQuestion} from '@utils/triviaTicket';
import {useAudioPlayer} from '../../hooks/useAudioPlayer';
import {
  trackScreenView,
  trackChatSessionStart,
  trackChatMessage,
} from '@services/analytics';
import {TypingWatch, createTypingSender} from '@utils/typingSignal';
import {SwipeToReply} from '@components/SwipeToReply';
import {ReplyBar} from '@components/ReplyBar';
import {
  HIGHLIGHT_MS,
  canReplyTo,
  localReplyPreview,
  quoteAccessibilityLabel,
  quoteName,
  quoteText,
  replyBarLabel,
} from '@utils/messageReply';

// Long enough for TriviaBot's two messages (the result and the next question).
const MARK_READ_DELAY_MS = 500;

// After the last "go to the newest message" of a burst, go once more: longer
// than a scroll animation, short enough to pass for part of the same movement.
const END_SETTLE_MS = 350;
// Closer to the end than this counts as being at the newest message: it is
// still on screen, and a nudge of the list is not a decision to stop following.
const AT_END_PX = 80;
// While the list is on its way to the newest message (our own request), the
// places it reports on the way do not mean the person left it. Longer than a
// scroll animation plus the settling pass.
const HEADING_MS = 700;
// The first row on screen keeps its place when rows are added above it.
const KEEP_VISIBLE_ROWS = {minIndexForVisible: 0};

type ChatScreenRouteProp = RouteProp<
  {Chat: {userId: string; username: string}},
  'Chat'
>;

// API returns array directly, not wrapped in object
type MessagesResponse = Message[];

// Merge a server-authoritative message into the cached list, reconciling it with
// any optimistic temp echo of the same outgoing message so the two never coexist
// and a message is never inserted twice — whether the server copy arrives via the
// HTTP send-response or a WebSocket frame.
function mergeMessage(
  list: MessagesResponse | undefined,
  incoming: Message,
  tempId?: string,
): MessagesResponse {
  const current = list ?? [];
  // The authoritative copy is already present (a repeated WS frame, or the HTTP
  // copy after a WS copy): keep one, and drop any lingering temp row.
  if (current.some(m => m.id === incoming.id)) {
    return tempId ? current.filter(m => m.id !== tempId) : current;
  }
  // Reconcile the optimistic echo in place (preserving its position). Prefer the
  // exact temp id from the send; otherwise match an own-message temp by
  // sender/receiver/content (covers a WS self-echo, mirroring the web client).
  const tempIndex = current.findIndex(m =>
    tempId
      ? m.id === tempId
      : typeof m.id === 'string' &&
        m.id.startsWith('temp-') &&
        m.senderId === incoming.senderId &&
        m.receiverId === incoming.receiverId &&
        m.content === incoming.content,
  );
  if (tempIndex !== -1) {
    const next = current.slice();
    next[tempIndex] = incoming;
    return next;
  }
  return [...current, incoming];
}

// Render messages in honest chronological order. The server orders by createdAt,
// but WS frames and the HTTP send-response can land out of order (a bot's reply is
// pushed before the POST /api/messages response returns), so sort client-side.
// Stable on exact-timestamp ties and on missing/invalid dates: both fall back to
// the original insertion order via a decorated index, so ordering never depends on
// a NaN comparison.
//
// A message that is still being sent has only the phone's clock, which need not
// agree with the server's. Ordered by it, the row sat below a bot's reply
// whenever the phone ran ahead, then moved up when the server's copy took its
// place: the last rows changed places on every answer. So it is ordered by where
// it was added instead: just after the newest message already in the list.
function sortByCreatedAt(list: MessagesResponse): MessagesResponse {
  const timeOf = (m: Message): number | null => {
    if (m.createdAt == null) return null;
    const t = new Date(m.createdAt).getTime();
    return Number.isNaN(t) ? null : t;
  };
  let newest = Number.NEGATIVE_INFINITY;
  return list
    .map((message, index) => {
      const sending =
        typeof message.id === 'string' && message.id.startsWith('temp-');
      const time = sending ? newest : timeOf(message);
      if (!sending && time !== null && time > newest) {
        newest = time;
      }
      return {message, index, time};
    })
    .sort((a, b) => {
      const ta = a.time;
      const tb = b.time;
      if (ta === null || tb === null || ta === tb) {
        return a.index - b.index;
      }
      return ta - tb;
    })
    .map(entry => entry.message);
}

export function ChatScreen() {
  const theme = useAppTheme();
  const route = useRoute<ChatScreenRouteProp>();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const [quietAfter, setQuietAfter] = useState(0);
  const [acting, setActing] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [personOpen, setPersonOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const {isConnected, onMessage, onMessagesRead, onTyping, sendTyping, checkConnection} =
    useWebSocket();
  const {user} = useUser();

  const {userId, username} = route.params;
  useEffect(() => setQuietAfter(0), [userId]);

  // Who this is: the facts of the Discover card, so nobody has to leave the
  // chat to remember. A failed load leaves the name alone. A bot has no card,
  // but its picture comes from the same answer: without it the header showed
  // a letter tile where the chat list shows the bot's picture.
  // Read when the card opens: no event says that the other person ended the
  // friendship, and by default nothing is ever read again.
  const friendState = useQuery({
    ...friendStatusQuery(userId),
    enabled: personOpen && !isBot(username),
    staleTime: 30000,
  });
  const card = useQuery({
    queryKey: ['person-card', userId, user?.id],
    queryFn: () => personCardApi.get(userId),
    enabled: !!userId,
    staleTime: 60 * 1000,
    retry: false,
  }).data ?? null;
  const person = isBot(username) ? null : card;

  const challengeToDuel = async () => {
    try {
      const {duel} = await duelApi.create({opponentId: userId, allowBot: false});
      // Cross-tab navigation into the Duels stack, as Discover does it.
      // @ts-ignore - navigation types
      navigation.navigate('Duels', duelInDuelsTab(duel.id));
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to start a duel. Please try again.');
    }
  };

  const ignorePerson = () => {
    Alert.alert(
      'Ignore User',
      `Are you sure you want to ignore ${username}? You will no longer see each other.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Ignore',
          style: 'destructive',
          onPress: async () => {
            try {
              await apiClient.post(`/api/users/${userId}/ignore`);
              refreshAfterIgnore(queryClient, userId);
              navigation.goBack();
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to ignore user');
            }
          },
        },
      ],
    );
  };
  const flatListRef = useRef<FlatList>(null);

  // Going to the newest message. The list's own scrollToEnd works from where it
  // believes its end is: exact only while the last row's measured place is still
  // valid, otherwise the average row height times the row count, which in a long
  // chat can be many screens short. The scroll view underneath knows its real end.
  // Whether the person is at the newest message. Android leaves out scroll
  // reports that come too soon after the last one, and a list on its way to
  // the end reports places short of it, so this is not simply the last report:
  // our own request to go there sets it, and reports on the way do not unset it.
  const atEnd = useRef(true);
  const headingUntil = useRef(0);
  const toNewest = useMemo(
    () =>
      followEnd(animated => {
        atEnd.current = true;
        headingUntil.current = Date.now() + HEADING_MS;
        const list = flatListRef.current;
        const view = list?.getScrollResponder?.() as
          | {scrollToEnd?: (options: {animated: boolean}) => void}
          | null
          | undefined;
        if (view?.scrollToEnd) {
          view.scrollToEnd({animated});
        } else {
          list?.scrollToEnd({animated});
        }
      }, END_SETTLE_MS),
    [],
  );
  useEffect(() => () => toNewest.stop(), [toNewest]);

  // The chat lays out its newest messages only (utils/chatWindow.ts): this many.
  const [shownCount, setShownCount] = useState(CHAT_PAGE);
  // Messages that arrived while the person was reading further up.
  const [newBelow, setNewBelow] = useState(0);
  // The list as it was when last looked at: what is new is measured from it.
  const known = useRef<{newestId: string | null; total: number}>({newestId: null, total: 0});
  const pendingOriginal = useRef<string | null>(null);

  const [isOtherUserTyping, setIsOtherUserTyping] = useState(false);
  const typingWatch = useMemo(() => new TypingWatch(setIsOtherUserTyping), []);
  const [, setIsTyping] = useState(false);

  // Replying to one particular message: the message being answered, and the
  // original that is ringed for a moment after a tap on its quote.
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  // The last typed message that could not be sent, for the text box to take back.
  const [unsent, setUnsent] = useState<{text: string} | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setReplyingTo(null);
    setHighlightedId(null);
  }, [userId]);
  useEffect(
    () => () => {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
    },
    [],
  );

  // Audio player hook
  const {
    isPlaying: audioIsPlaying,
    currentPosition: audioCurrentPosition,
    play: playAudio,
    pause: pauseAudio,
    currentlyPlayingId,
  } = useAudioPlayer();

  // Track screen view and chat session start on mount
  useEffect(() => {
    trackScreenView({screen_name: 'Chat', screen_class: 'ChatScreen'});
    trackChatSessionStart(userId);
  }, [userId]);

  const contact = useQuery({
    queryKey: ['contact', userId, user?.id],
    queryFn: () => apiClient.get<{paused: boolean}>(`/api/messages/${userId}/contact`),
    enabled: !!userId && !isBot(username),
    refetchInterval: 30000,
    retry: false,
  });

  // Fetch message history
  const {
    data: messagesData,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['messages', userId],
    queryFn: async () => {
      const fresh = await apiClient.get<MessagesResponse>(
        `/api/messages/${userId}`,
      );
      return withStillSending(
        fresh,
        queryClient.getQueryData<MessagesResponse>(['messages', userId]),
      );
    },
    staleTime: 0, // Always fetch fresh data
  });

  // Send message mutation
  const sendMessageMutation = useMutation<
    Message,
    Error,
    {content: string; replyTo: Message | null; typed: boolean},
    {tempId: string}
  >({
    mutationFn: async ({content, replyTo}) => {
      // Only the id travels; the server builds the quote from its own copy.
      return await apiClient.post<Message>('/api/messages', {
        receiverId: userId,
        content,
        ...(replyTo ? {replyToId: replyTo.id} : {}),
      });
    },
    onMutate: ({content, replyTo}) => {
      // A reply comes over the live connection: find out soon if it is dead.
      checkConnection();
      // Optimistic echo: show the user's own message immediately, in order.
      // Waiting for the HTTP response (as this used to) let the bot's WebSocket
      // reply — pushed by the server before that response returns — render first.
      const tempId = `temp-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
      const optimisticMessage: Message = {
        id: tempId,
        senderId: user?.id ?? '',
        receiverId: userId,
        content,
        messageType: 'text',
        audioData: null,
        audioDuration: null,
        isRead: false,
        createdAt: new Date().toISOString(),
        replyToId: replyTo?.id ?? null,
        replyTo: replyTo ? localReplyPreview(replyTo) : null,
      };
      queryClient.setQueryData<MessagesResponse>(['messages', userId], old =>
        old ? [...old, optimisticMessage] : [optimisticMessage],
      );

      return {tempId};
    },
    onSuccess: (newMessage, _sent, context) => {
      // Reconcile: swap the temp echo for the server copy in place (never both).
      queryClient.setQueryData<MessagesResponse>(['messages', userId], old =>
        mergeMessage(old, newMessage, context?.tempId),
      );

      // A bot answers over the live connection. While that is down, load the
      // chat again to show the reply the server has saved.
      if (isBot(username) && !isConnected) {
        queryClient.invalidateQueries({queryKey: ['messages', userId]});
      }

      // Note: REST endpoint handles WebSocket delivery to online receivers
      // and push notifications for offline receivers - no need to call wsSendMessage
    },
    onError: (error, sent, context) => {
      void contact.refetch();
      // What was typed is not lost: it goes back to the text box, with the
      // message it answers. A tapped trivia answer can be tapped again.
      if (sent.typed) {
        setUnsent({text: sent.content});
        if (sent.replyTo) setReplyingTo(sent.replyTo);
      }
      Alert.alert('Message not sent', error.message.replace(/^\d+: /, ''));
      if (context?.tempId) {
        queryClient.setQueryData<MessagesResponse>(['messages', userId], old =>
          old ? old.filter(m => m.id !== context.tempId) : old,
        );
      }
    },
  });

  // Send audio message mutation
  const sendAudioMessageMutation = useMutation({
    mutationFn: async ({
      audioBase64,
      duration,
    }: {
      audioBase64: string;
      duration: number;
    }) => {
      return await apiClient.post<Message>('/api/messages', {
        receiverId: userId,
        content: '[Voice Message]',
        messageType: 'audio',
        audioData: audioBase64,
        audioDuration: duration,
      });
    },
    onSuccess: newMessage => {
      // Optimistically update the message list
      queryClient.setQueryData<MessagesResponse>(
        ['messages', userId],
        old => {
          if (!old) return [newMessage];
          return [...old, newMessage];
        },
      );
    },
    onError: (error: any) => {
      void contact.refetch();
      Alert.alert('Error', error.message || 'Failed to send voice message');
    },
  });

  // Mark this person's messages as read: one request for a burst of them (the
  // server marks the whole chat), then the list and the tab's dot follow.
  const readMarker = useMemo(
    () =>
      coalesce(() => {
        apiClient
          .post(`/api/messages/${userId}/read`)
          .then(() => refreshChatLists(queryClient))
          .catch(error => console.error('Mark as read failed:', error?.message));
      }, MARK_READ_DELAY_MS),
    [userId, queryClient],
  );
  // Leaving within that moment must not lose it.
  useEffect(() => () => readMarker.flush(), [readMarker]);

  // Delete conversation mutation
  const deleteConversationMutation = useMutation({
    mutationFn: async () => {
      return await apiClient.delete(`/api/conversations/${userId}`);
    },
    onSuccess: () => {
      // Navigate back and invalidate conversations list
      navigation.goBack();
      queryClient.invalidateQueries({queryKey: ['conversations']});
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to delete conversation');
    },
  });

  // WebSocket: Listen for new messages
  useEffect(() => {
    const unsubscribe = onMessage((messageData) => {
      const message = messageData as unknown as Message;

      // Only add if message is from/to the current chat
      if (
        message.senderId === userId ||
        (message.senderId === user?.id && message.receiverId === userId)
      ) {
        queryClient.setQueryData<MessagesResponse>(['messages', userId], old =>
          // Dedups by id and reconciles a still-pending optimistic echo, so a
          // server copy arriving here can never coexist with its temp row.
          mergeMessage(old, message),
        );

        // It is marked read by the effect below, once it is in the list.
        if (message.senderId === userId) {
          typingWatch.signal(false);
        }
      }
    });

    return unsubscribe;
  }, [userId, user?.id, queryClient, onMessage, typingWatch]);

  // WebSocket: the person in this chat has just read my messages. Without this
  // the ticks changed only after leaving the chat and coming back.
  useEffect(() => {
    return onMessagesRead(readerId => {
      if (readerId !== userId || !user?.id) return;
      queryClient.setQueryData<MessagesResponse>(['messages', userId], old =>
        old?.map(message =>
          message.senderId === user.id && !message.isRead
            ? {...message, isRead: true}
            : message,
        ),
      );
    });
  }, [userId, user?.id, queryClient, onMessagesRead]);

  // "… is typing", outgoing: thinned to one signal when typing starts, one
  // every few seconds while it goes on and one when it stops.
  // Through a ref, so a new function identity from the context cannot recreate
  // the sender (which would report a false "stopped" in mid-message).
  const sendTypingRef = useRef(sendTyping);
  sendTypingRef.current = sendTyping;
  const typingSender = useMemo(
    () => createTypingSender(active => sendTypingRef.current(userId, active)),
    [userId],
  );
  // Leaving the chat in the middle of a message counts as stopping.
  useEffect(() => () => typingSender.typing(false), [typingSender]);

  // "… is typing", incoming: only for the person in this chat. It hides when
  // they stop, when their message arrives, or by itself after a few seconds.
  useEffect(() => {
    const unsubscribe = onTyping((senderId, active) => {
      if (senderId === userId) typingWatch.signal(active);
    });
    return () => {
      unsubscribe();
      typingWatch.clear();
    };
  }, [userId, onTyping, typingWatch]);

  // Mark as read when the chat opens with unread messages from this person, and
  // whenever a new one arrives. Not on every change of the list: my own message
  // changes it too.
  const newestUnreadId = useMemo(
    () => messagesData?.filter(m => m.senderId === userId && !m.isRead).at(-1)?.id,
    [messagesData, userId],
  );
  useEffect(() => {
    if (newestUnreadId) readMarker.schedule();
  }, [newestUnreadId, readMarker]);

  // Render list in chronological order regardless of WS-vs-HTTP arrival order.
  // Must run before any early return so hook order stays stable.
  const messages = useMemo(
    () => sortByCreatedAt(messagesData ?? []),
    [messagesData],
  );
  const activeQuestion = isTriviaBot(username) ? activeTriviaIndex(messages, userId) : -1;
  const activeQuestionId = activeQuestion >= 0 ? messages[activeQuestion]?.id : undefined;

  // Only the newest rows are laid out, all of them mounted. At the newest
  // message the window slides along; further up it only grows below.
  const visible = useMemo(() => shownMessages(messages, shownCount), [messages, shownCount]);
  const total = messages.length;
  // What is new is read from the list itself, so it does not matter how a
  // message came in (live, with a send, or with a reload of the chat after a
  // reconnect), and one delivered twice counts once. Your own message always
  // takes you to it. Someone else's does while you are at the newest message;
  // further up it is counted instead, and the rows only grow below you.
  const ownId = user?.id;
  useEffect(() => {
    const was = known.current;
    known.current = {newestId: total ? messages[total - 1].id : null, total};
    const added = addedSince(messages, was.newestId, was.total);
    const follow = added.count > 0 && (atEnd.current || added.rows.some(m => m.senderId === ownId));
    if (follow) {
      // Heading there from this moment, not from when the pass is made: as
      // the new row comes in and the oldest leaves, the list reports places
      // short of its new end, and a second message may follow at once.
      atEnd.current = true;
      headingUntil.current = Date.now() + HEADING_MS;
      setNewBelow(0);
      setTimeout(() => {
        toNewest.go(true);
      }, 100);
    } else if (added.count > 0) {
      setNewBelow(count => count + added.count);
    }
    // Only when the rows changed: a message being marked read is not a
    // reason to take the earlier rows away from someone who opened them.
    if (added.count > 0 || total !== was.total) {
      const following = atEnd.current;
      setShownCount(shown => afterMessagesChanged({shown, total, added: added.count, atEnd: following}));
    }
  }, [messages, total, ownId, toNewest]);
  const earlier = earlierState({total, shown: shownCount, serverLimit: SERVER_HISTORY_LIMIT});

  // The person goes, or is taken, somewhere else in the list: no pass to the
  // newest message still due may undo that.
  const leaveEnd = () => {
    toNewest.cancel();
    headingUntil.current = 0;
    atEnd.current = false;
  };

  // The rows above come in and the row being read stays where it is: that is
  // the list's own doing (maintainVisibleContentPosition, below), not a scroll
  // from here.
  const revealEarlier = () => {
    leaveEnd();
    setShownCount(shown => showEarlier(total, shown));
  };

  // Every scroll report, and where a drag or a fling came to rest.
  const onListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, layoutMeasurement, contentSize} = event.nativeEvent;
    const end = contentSize.height - (contentOffset.y + layoutMeasurement.height) <= AT_END_PX;
    if (!end && Date.now() < headingUntil.current) return; // on its way there
    atEnd.current = end;
    if (end) setNewBelow(count => (count ? 0 : count));
  };

  const goToRow = (messageId: string, rows: MessagesResponse) => {
    const index = rows.findIndex(m => m.id === messageId);
    if (index < 0) return;
    try {
      flatListRef.current?.scrollToIndex({index, viewPosition: 0.5, animated: true});
    } catch {
      // Not laid out yet; onScrollToIndexFailed tries again.
    }
  };
  // A quote's original further back than what is shown: once the rows up to it
  // are there, go to it.
  useEffect(() => {
    const id = pendingOriginal.current;
    if (!id) return;
    pendingOriginal.current = null;
    const timer = setTimeout(() => goToRow(id, visible), 80);
    return () => clearTimeout(timer);
  }, [visible]);
  const cues = messages.filter(m => {
    if (m.senderId !== userId || m.receiverId !== user?.id || !m.safetyPrompt) return false;
    if (!quietAfter) return true;
    // New cues are server-authorized. Keep stale language prompts hidden
    // without suppressing future cues in a chat left open for a week.
    const elapsed = new Date(m.createdAt ?? 0).getTime() - quietAfter;
    return m.safetyPrompt === 'language' ? elapsed >= 7 * 86_400_000 : elapsed > 0;
  }).reverse();
  const prompt = cues.find(m => m.safetyPrompt === 'threat') ?? cues[0];
  const answer = async (block: boolean) => {
    setActing(true);
    try {
      if (block) {
        await apiClient.post('/api/users/ignore', {userId});
        refreshAfterIgnore(queryClient, userId);
        navigation.goBack();
      } else {
        await apiClient.post(`/api/messages/${prompt.id}/dismiss-prompt`);
        setQuietAfter(new Date(prompt.createdAt ?? 0).getTime());
        queryClient.invalidateQueries({queryKey: ['messages', userId]});
      }
    } catch {
      Alert.alert('Could not save your choice', 'Please try again.');
    } finally {
      setActing(false);
    }
  };

  // Handle send message
  const handleSendMessage = (content: string, typed = true) => {
    if (contact.data?.paused) return;
    trackChatMessage({
      message_length: content.length,
      recipient_id: userId,
    });
    sendMessageMutation.mutate({content, replyTo: replyingTo, typed});
    setReplyingTo(null);
  };

  const replyAllowed = {botChat: isBot(username), paused: !!contact.data?.paused};

  // A tap on a quote: bring the original into view and ring it for a moment.
  // An original further back than the loaded history is simply not there.
  const showOriginal = (messageId: string) => {
    const index = messages.findIndex(m => m.id === messageId);
    if (index < 0) return;
    // A pass to the newest message that is still due must not undo this.
    // Whether the person is still at the newest message afterwards is for the
    // scroll reports to say: an original already in view moves nothing, and
    // then no report comes.
    toNewest.cancel();
    headingUntil.current = 0;
    const needed = messages.length - index;
    if (needed > shownCount) {
      // Further back than what is shown: show the rows up to it, then go.
      atEnd.current = false;
      pendingOriginal.current = messageId;
      setShownCount(needed);
    } else {
      goToRow(messageId, visible);
    }
    setHighlightedId(messageId);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
  };

  // Handle send audio message
  const handleSendAudio = (audioBase64: string, duration: number) => {
    if (contact.data?.paused) return;
    trackChatMessage({
      message_length: 0,
      recipient_id: userId,
      message_type: 'audio',
      audio_duration: duration,
    });
    sendAudioMessageMutation.mutate({audioBase64, duration});
  };

  // Handle typing status
  const handleTyping = (typing: boolean) => {
    setIsTyping(typing);
    typingSender.typing(typing);
  };

  // Handle audio play/pause for a specific message
  const handleAudioPlayPause = useCallback(
    (message: Message) => {
      if (!message.audioData) return;

      if (currentlyPlayingId === message.id && audioIsPlaying) {
        pauseAudio();
      } else {
        playAudio(message.audioData, message.id);
      }
    },
    [currentlyPlayingId, audioIsPlaying, pauseAudio, playAudio],
  );

  const handleDeleteConversation = () => {
    Alert.alert(
      'Delete Conversation',
      `Are you sure you want to delete this conversation with ${username}? This action cannot be undone.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => deleteConversationMutation.mutate(),
        },
      ],
    );
  };

  // Render message item
  const renderMessage = ({item}: {item: Message}) => {
    const isThisPlaying = currentlyPlayingId === item.id && audioIsPlaying;
    const isOwnMessage = item.senderId === user?.id;

    // TriviaBot questions render as a tappable "perforated ticket"; the
    // active one is found by activeTriviaIndex (older ones lock once answered).
    // Gated on isTriviaBot(username) (this chat's other party) for tighter
    // matching than the web parser alone.
    const trivia =
      !isOwnMessage && isTriviaBot(username)
        ? parseTriviaQuestion(item.content)
        : null;

    if (trivia) {
      return (
        <View style={styles.triviaContainer}>
          <TriviaTicket
            data={trivia}
            disabled={item.id !== activeQuestionId || !!contact.data?.paused}
            onAnswer={n => handleSendMessage(String(n), false)}
          />
        </View>
      );
    }

    const onReply = canReplyTo(item, replyAllowed)
      ? () => setReplyingTo(item)
      : undefined;
    const quoted = item.replyTo ?? null;

    return (
      <SwipeToReply onReply={onReply}>
        <MessageBubble
          message={item}
          isOwnMessage={isOwnMessage}
          isPlaying={isThisPlaying}
          currentPosition={isThisPlaying ? audioCurrentPosition : 0}
          onPlayPause={() => handleAudioPlayPause(item)}
          quote={
            quoted
              ? {
                  name: quoteName(quoted, user?.id, username),
                  text: quoteText(quoted),
                  voice: quoted.kind === 'voice',
                  label: quoteAccessibilityLabel(quoted, user?.id, username),
                }
              : null
          }
          onPressQuote={quoted ? () => showOriginal(quoted.id) : undefined}
          highlighted={highlightedId === item.id}
          onReply={onReply}
        />
      </SwipeToReply>
    );
  };

  // Render empty state
  const renderEmptyState = () => {
    if (isLoading) return null;

    // A new conversation opens with the person's whole card.
    if (person) {
      return (
        <View style={styles.introState}>
          <ChatIntroCard person={person} />
        </View>
      );
    }

    return (
      <View style={styles.emptyState}>
        <Text variant="bodyLarge" style={styles.emptyText}>
          No messages yet
        </Text>
        <Text
          variant="bodySmall"
          style={[styles.emptySubtext, {color: theme.colors.onSurfaceVariant}]}>
          Start a conversation with {username}
        </Text>
      </View>
    );
  };

  // Error state
  if (isError && !messagesData) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header
          style={[styles.header, {borderBottomColor: theme.colors.outline}]}>
          <Appbar.BackAction onPress={() => navigation.goBack()} />
          <Appbar.Content title={username} />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <Text
            variant="bodyLarge"
            style={[styles.errorText, {color: theme.colors.error}]}>
            Error loading messages
          </Text>
          <Text
            variant="bodySmall"
            style={[styles.errorSubtext, {color: theme.colors.onSurfaceVariant}]}>
            {error?.message || 'Something went wrong'}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={KEYBOARD_BEHAVIOR}
      keyboardVerticalOffset={0}>
      {/* Header */}
      <Appbar.Header
        style={[styles.header, {borderBottomColor: theme.colors.outline}]}>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <ChatPersonHeader
          username={username}
          avatarUrl={card?.avatarUrl ?? null}
          person={person}
          onPress={() => setPersonOpen(true)}
        />
        {!isBot(username) && (
          <Appbar.Action icon="flag" accessibilityLabel="Report user" onPress={() => setReportOpen(true)} />
        )}
        <Appbar.Action
          icon="delete"
          onPress={handleDeleteConversation}
          disabled={deleteConversationMutation.isPending}
        />
      </Appbar.Header>

      {reportOpen && (
        <UserReportDialog
          key={userId}
          userId={userId}
          username={username}
          context="conversation"
          onDismiss={() => setReportOpen(false)}
          onSubmitted={blocked => {
            if (blocked) navigation.goBack();
          }}
        />
      )}
      {/* The person's card, from a tap on the header */}
      {person && (
        <UserActionsMenu
          inChat
          visible={personOpen}
          user={{...person, distance: person.distance ?? undefined} as any}
          onDismiss={() => setPersonOpen(false)}
          onMessage={() => undefined}
          onChallenge={challengeToDuel}
          onRate={() => setRateOpen(true)}
          onReport={() => setReportOpen(true)}
          onIgnore={ignorePerson}
          onRemoveFriend={friendState.data?.status === 'friends' ? () => setRemoveOpen(true) : undefined}>
          <View style={styles.personMore} testID="chat-person-more">
            <Text variant="bodySmall" testID="chat-person-rating" style={{color: theme.colors.onSurfaceVariant}}>
              {ratingText(person)}
            </Text>
            {typeof person.matchPercentage === 'number' && (
              <MatchPercentage percentage={person.matchPercentage} size="small" />
            )}
            {!!person.bio && (
              <Text variant="bodyMedium" style={{color: theme.colors.onSurface}}>
                {person.bio}
              </Text>
            )}
            <AddFriend userId={userId} username={username} />
          </View>
        </UserActionsMenu>
      )}
      {!isBot(username) && (
        <RateUserDialog
          visible={rateOpen}
          userId={userId}
          username={username}
          onDismiss={() => setRateOpen(false)}
        />
      )}
      {removeOpen && (
        <RemoveFriendDialog userId={userId} username={username} onDismiss={() => setRemoveOpen(false)} />
      )}
      {/* Messages List */}
      <View style={[styles.messagesContainer, {backgroundColor: theme.colors.background}]}>
        {isLoading ? (
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" />
            <Text
              variant="bodyMedium"
              style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
              Loading messages...
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.listFrame}>
            <FlatList
              ref={flatListRef}
              data={visible}
              keyExtractor={item => item.id}
              renderItem={renderMessage}
              contentContainerStyle={styles.messagesList}
              ListEmptyComponent={renderEmptyState}
              ListHeaderComponent={<EarlierMessages state={earlier} onShow={revealEarlier} />}
              // Every shown row stays mounted, so no height is estimated: a
              // list that estimates cannot rest at its end (utils/chatWindow.ts).
              // The list never unmounts its first `initialNumToRender` rows,
              // whatever is on screen, so that number is kept at the row count.
              initialNumToRender={Math.max(CHAT_PAGE, visible.length)}
              maxToRenderPerBatch={Math.max(CHAT_PAGE, visible.length)}
              windowSize={201}
              // Rows added above ("Show earlier messages") leave the rows on
              // screen where they are. The platform does this as it mounts the
              // rows; a scroll sent from here afterwards can arrive before they
              // are mounted and be cut short, and shows the wrong rows meanwhile.
              maintainVisibleContentPosition={KEEP_VISIBLE_ROWS}
              // A new height is not by itself a reason to move: it is followed
              // only just after one (see followEnd). The frame changing is one:
              // the chat was laid out, or the keyboard or the reply bar moved it.
              onContentSizeChange={(_width, height) => toNewest.sized(height)}
              // For someone at the newest message only: the keyboard or the
              // reply bar must not take a reader away from what they read.
              onLayout={() => {
                if (atEnd.current) toNewest.go(false);
              }}
              // Every report: at a higher throttle Android drops the last
              // one of a scroll, and the list would not know where it stopped.
              onScroll={onListScroll}
              scrollEventThrottle={16}
              onScrollEndDrag={onListScroll}
              onMomentumScrollEnd={onListScroll}
              // Someone who starts to scroll is reading: the pass still due
              // must not pull the list from under their finger. Where they
              // end up is for the reports that follow to say.
              onScrollBeginDrag={() => {
                toNewest.cancel();
                headingUntil.current = 0;
              }}
              onScrollToIndexFailed={info => {
                // The row has not been measured yet: go near it, then to it.
                flatListRef.current?.scrollToOffset({
                  offset: info.averageItemLength * info.index,
                  animated: false,
                });
                setTimeout(() => {
                  try {
                    flatListRef.current?.scrollToIndex({
                      index: info.index,
                      viewPosition: 0.5,
                      animated: true,
                    });
                  } catch {
                    // Still not there; the ring alone will have to do.
                  }
                }, 80);
              }}
            />
            <NewMessagesBelow
              count={newBelow}
              onPress={() => {
                atEnd.current = true;
                setNewBelow(0);
                toNewest.go(true);
              }}
            />
            </View>

            {/* Typing Indicator */}
            {isOtherUserTyping && <TypingIndicator username={username} />}
          </>
        )}
      </View>

      {contact.data?.paused && (
        <View style={[styles.checkIn, {backgroundColor: theme.colors.surfaceVariant}]}>
          <Text variant="titleSmall">Conversation paused</Text>
          <Text>Please don’t contact this person elsewhere. If you suspect they’re under 18, report the account.</Text>
          <View style={styles.checkActions}>
            <Button compact onPress={() => setReportOpen(true)}>Report concern</Button>
            <Button compact onPress={() => navigation.goBack()}>Close chat</Button>
          </View>
        </View>
      )}
      {!contact.data?.paused && !isBot(username) && prompt && (
        <View style={[styles.checkIn, {backgroundColor: theme.colors.surfaceVariant}]}>
          <Text variant="titleSmall">Do you want to block {username}?</Text>
          <Text numberOfLines={2}>“{prompt.content}”</Text>
          <Text variant="bodySmall">Blocking removes any friendship. “No” quiets prompts here for 7 days, except for threats or insults after you ask them to stop.</Text>
          <View style={styles.checkActions}>
            <Button compact disabled={acting} onPress={() => answer(true)}>Yes, block</Button>
            <Button compact disabled={acting} onPress={() => answer(false)}>No</Button>
            <Button compact disabled={acting} onPress={() => setReportOpen(true)}>Report</Button>
          </View>
        </View>
      )}
      {replyingTo && !contact.data?.paused && (
        <ReplyBar
          label={replyBarLabel(replyingTo, user?.id, username)}
          text={quoteText(localReplyPreview(replyingTo))}
          voice={replyingTo.messageType === 'audio'}
          onCancel={() => setReplyingTo(null)}
        />
      )}
      {/* Message Input */}
      <MessageInput
        onSend={handleSendMessage}
        onSendAudio={handleSendAudio}
        onTyping={handleTyping}
        focusKey={replyingTo?.id ?? null}
        restore={unsent}
        disabled={
          !!contact.data?.paused ||
          isLoading ||
          sendMessageMutation.isPending ||
          sendAudioMessageMutation.isPending
        }
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  checkIn: {paddingHorizontal: 16, paddingTop: 8, gap: 4},
  checkActions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  container: {
    flex: 1,
  },
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  messagesContainer: {
    flex: 1,
  },
  // Holds the list and what floats over it (the "new messages below" marker).
  listFrame: {flex: 1},
  messagesList: {
    paddingVertical: 8,
    flexGrow: 1,
  },
  triviaContainer: {
    marginVertical: 4,
    marginHorizontal: 12,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 16,
  },
  introState: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 24,
  },
  personMore: {
    gap: 10,
    marginBottom: 12,
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 48,
  },
  emptyText: {
    fontWeight: '600',
    marginBottom: 8,
  },
  emptySubtext: {
    textAlign: 'center',
  },
  errorText: {
    fontWeight: '600',
    marginBottom: 8,
  },
  errorSubtext: {
    textAlign: 'center',
  },
});

export default ChatScreen;
