import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, IconButton, Text} from 'react-native-paper';
import {Alert} from 'react-native';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {PostActions} from '@components/PostActions';
import {FeedScreen} from './FeedScreen';
import {PostDetailsScreen} from './PostDetailsScreen';

// The heart on both screens used to call an endpoint that did not exist (every
// tap 404'd) and guessed at like state from a `likes` array the server never
// sent. It now reads the server's `likeCount` / `likedByMe` and toggles with
// POST / DELETE, optimistically, rolling back on failure.
//
// The like mutations also `onSettled: invalidate`, so a tap is followed by a
// refetch. The GET mock below is therefore a small *stateful* fake server rather
// than a fixed value: a static GET would answer that refetch with the pre-tap
// post and "un-like" it again — which would be a bug in the mock, not the screen.

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();

jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));

jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'user-1', username: 'me'}}),
}));

jest.mock('@react-navigation/native', () => {
  const {useEffect} = require('react');
  return {
    useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
    useRoute: () => ({params: {postId: 'post-1'}}),
    useIsFocused: () => true,
    // FeedScreen's real dependency: fire the focus effect once on mount, the
    // same as a screen that's focused as soon as it appears. `effect` is a
    // stable useCallback in the screen, so keying the deps on it runs it once.
    useFocusEffect: (effect: () => void) =>
      useEffect(() => effect(), [effect]),
  };
});

// Not under test; it runs its own query and would fight the apiClient mock.
jest.mock('@components/EmailVerificationBanner', () => ({
  EmailVerificationBanner: () => null,
}));

const makePost = (over: Record<string, unknown> = {}) => ({
  id: 'post-1',
  userId: 'author-1',
  content: 'flat white, no notes',
  createdAt: new Date().toISOString(),
  likeCount: 0,
  likedByMe: false,
  // The server sends the `commentCount` cache on the feed payloads. It never
  // sends a `comments` array there — FeedScreen used to read `comments.length`,
  // so its badge was pinned at 0 forever.
  commentCount: 0,
  author: {id: 'author-1', username: 'barista', avatarUrl: null},
  ...over,
});

/** The state of the one post our fake server knows about. */
type ServerPost = {likeCount: number; likedByMe: boolean; commentCount: number};

/**
 * Wire the apiClient mock to a tiny stateful server: GET reflects whatever the
 * like/unlike calls have already done, exactly as the real one would. Returns the
 * mutable state so a test can assert on it.
 */
const fakeServer = (
  shape: 'feed' | 'details',
  initial: Partial<ServerPost> = {},
  comments: Record<string, unknown>[] = [],
) => {
  const state: ServerPost = {
    likeCount: 0,
    likedByMe: false,
    commentCount: 0,
    ...initial,
  };
  mockGet.mockImplementation(async () => {
    const post = makePost(state);
    return shape === 'feed' ? [post] : {post, comments};
  });
  mockPost.mockImplementation(async () => {
    state.likeCount += 1;
    state.likedByMe = true;
    return {likeCount: state.likeCount, liked: true};
  });
  mockDelete.mockImplementation(async () => {
    state.likeCount = Math.max(0, state.likeCount - 1);
    state.likedByMe = false;
    return {likeCount: state.likeCount, liked: false};
  });
  return state;
};

/**
 * react-query settles its fetch on a macrotask, so a bare `act` around the
 * render leaves the screen in its loading state (no post, no heart). Flush.
 */
const flush = async () => {
  await act(async () => {
    await new Promise<void>(resolve => {
      setTimeout(() => resolve(), 0);
    });
  });
};

/**
 * Flush until `settled()` holds. react-query hops several macrotasks on the way
 * through a mutation (onMutate awaits cancelQueries; a rejection walks the error
 * path), and the exact number is not ours to predict — waiting a fixed number of
 * ticks makes the test flaky. Times out by simply giving up, so the assertion
 * that follows is what reports the failure.
 */
const flushUntil = async (settled: () => boolean, attempts = 25) => {
  for (let i = 0; i < attempts; i++) {
    if (settled()) return;
    await flush();
  }
};

// Torn down in afterEach — a tree left mounted keeps re-rendering after Jest has
// disposed the module registry ("import after the Jest environment was torn down").
const mounted: {tree: renderer.ReactTestRenderer; queryClient: QueryClient}[] = [];

const renderScreen = async (el: React.ReactElement) => {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false, gcTime: Infinity}, mutations: {retry: false, gcTime: Infinity}},
  });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={queryClient}>
        <PaperProvider theme={cafeLightTheme}>{el}</PaperProvider>
      </QueryClientProvider>,
    );
  });
  mounted.push({tree, queryClient});
  // The post arrives from the (mocked) API a tick later; wait for the heart.
  await flushUntil(() => heart(tree) !== undefined);
  return tree;
};

/** The heart IconButton — 'heart' when liked, 'heart-outline' when not. */
const heart = (tree: renderer.ReactTestRenderer) =>
  tree.root
    .findAllByType(IconButton)
    .find(n => n.props.icon === 'heart' || n.props.icon === 'heart-outline')!;

/** Wait for the heart to reach `icon` (or give up and let the assertion fail). */
const heartSettles = async (tree: renderer.ReactTestRenderer, icon: string) =>
  flushUntil(() => heart(tree)?.props.icon === icon);

/** The rendered like count. PostActions omits the label entirely at zero. */
const likeCount = (tree: renderer.ReactTestRenderer) => {
  const label = tree.root
    .findAllByType(Text)
    .map(n => n.props.children)
    .find(c => typeof c === 'number');
  return label === undefined ? 0 : label;
};

/** The props the screen actually handed the action row. */
const actions = (tree: renderer.ReactTestRenderer) =>
  tree.root.findByType(PostActions).props;

/**
 * Every numeric label PostActions rendered, in render order — like count first,
 * then comment count. A zero count renders no label at all, so it is simply
 * absent from this list.
 */
const countLabels = (tree: renderer.ReactTestRenderer) =>
  tree.root
    .findAllByType(Text)
    .map(n => n.props.children)
    .filter((c): c is number => typeof c === 'number');

/** A request the test can leave in flight and fail on cue — so the optimistic
 * update can be observed *before* the server answers. */
const deferred = () => {
  let reject!: (reason: Error) => void;
  const promise = new Promise<never>((_res, rej) => {
    reject = rej;
  });
  // react-query owns this rejection; keep Node from flagging it as unhandled.
  promise.catch(() => {});
  return {promise, reject};
};

/** Tap the heart, then wait for the UI to come to rest on `settlesOn`. */
const tapHeart = async (tree: renderer.ReactTestRenderer, settlesOn: string) => {
  await act(async () => {
    heart(tree).props.onPress();
  });
  await heartSettles(tree, settlesOn);
};

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockDelete.mockReset();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => {
    mounted.forEach(({tree, queryClient}) => {
      tree.unmount();
      queryClient.clear();
    });
  });
  mounted.length = 0;
  jest.restoreAllMocks();
});

describe('FeedScreen like toggle', () => {
  it('POSTs and increments when the heart is not yet liked', async () => {
    fakeServer('feed', {likeCount: 2, likedByMe: false});

    const tree = await renderScreen(<FeedScreen />);
    expect(heart(tree).props.icon).toBe('heart-outline');
    expect(likeCount(tree)).toBe(2);

    await tapHeart(tree, 'heart');

    expect(mockPost).toHaveBeenCalledWith('/api/posts/post-1/like');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(heart(tree).props.icon).toBe('heart');
    expect(likeCount(tree)).toBe(3);
  });

  it('DELETEs and decrements when the heart is already liked', async () => {
    fakeServer('feed', {likeCount: 3, likedByMe: true});

    const tree = await renderScreen(<FeedScreen />);
    expect(heart(tree).props.icon).toBe('heart');

    await tapHeart(tree, 'heart-outline');

    expect(mockDelete).toHaveBeenCalledWith('/api/posts/post-1/like');
    expect(mockPost).not.toHaveBeenCalled();
    expect(heart(tree).props.icon).toBe('heart-outline');
    expect(likeCount(tree)).toBe(2);
  });

  it('rolls the optimistic update back when the request fails', async () => {
    fakeServer('feed', {likeCount: 4, likedByMe: false});
    const pending = deferred();
    // The like never lands, so the fake server's state never moves — the refetch
    // that `onSettled` fires answers with the original post, same as production.
    mockPost.mockReturnValue(pending.promise);

    const tree = await renderScreen(<FeedScreen />);

    // Tap: the heart fills and the count moves *before* the server answers.
    await tapHeart(tree, 'heart');
    expect(heart(tree).props.icon).toBe('heart');
    expect(likeCount(tree)).toBe(5);

    // The request fails.
    pending.reject(new Error('500: Failed to like post'));
    await heartSettles(tree, 'heart-outline');

    expect(mockPost).toHaveBeenCalledWith('/api/posts/post-1/like');
    // Back to exactly where it started — and no modal thrown at the user.
    expect(heart(tree).props.icon).toBe('heart-outline');
    expect(likeCount(tree)).toBe(4);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('refetches the feed once the like settles, so it converges on the server', async () => {
    fakeServer('feed', {likeCount: 1, likedByMe: false});

    const tree = await renderScreen(<FeedScreen />);
    const getsBeforeTap = mockGet.mock.calls.length;

    await tapHeart(tree, 'heart');
    // `onSettled` invalidates the feed query: a fresh GET must have gone out.
    await flushUntil(() => mockGet.mock.calls.length > getsBeforeTap);

    expect(mockGet.mock.calls.length).toBeGreaterThan(getsBeforeTap);
    // ...and the refetched truth agrees with the optimistic flip, not against it.
    expect(heart(tree).props.icon).toBe('heart');
    expect(likeCount(tree)).toBe(2);
  });
});

describe('FeedScreen comment badge', () => {
  // The badge read `item.comments?.length`, but the feed payloads carry no
  // `comments` array — only the `commentCount` cache. So it always showed 0.
  it('shows the server-sent commentCount', async () => {
    fakeServer('feed', {likeCount: 0, likedByMe: false, commentCount: 7});

    const tree = await renderScreen(<FeedScreen />);

    expect(actions(tree).commentCount).toBe(7);
    // Like count is 0 (no label), so 7 is the only number on the row.
    expect(countLabels(tree)).toEqual([7]);
  });

  it('renders like and comment counts side by side, in that order', async () => {
    fakeServer('feed', {likeCount: 2, likedByMe: false, commentCount: 5});

    const tree = await renderScreen(<FeedScreen />);

    expect(actions(tree).likeCount).toBe(2);
    expect(actions(tree).commentCount).toBe(5);
    expect(countLabels(tree)).toEqual([2, 5]);
  });

  it('shows no comment badge at zero, and never NaN/undefined', async () => {
    fakeServer('feed', {likeCount: 0, likedByMe: false, commentCount: 0});

    const tree = await renderScreen(<FeedScreen />);

    expect(actions(tree).commentCount).toBe(0);
    expect(countLabels(tree)).toEqual([]);
  });
});

describe('PostDetailsScreen like toggle', () => {
  it('POSTs and increments when the heart is not yet liked', async () => {
    fakeServer('details', {likeCount: 1, likedByMe: false});

    const tree = await renderScreen(<PostDetailsScreen />);
    expect(heart(tree).props.icon).toBe('heart-outline');
    expect(likeCount(tree)).toBe(1);

    await tapHeart(tree, 'heart');

    expect(mockPost).toHaveBeenCalledWith('/api/posts/post-1/like');
    expect(heart(tree).props.icon).toBe('heart');
    expect(likeCount(tree)).toBe(2);
  });

  it('DELETEs and decrements when the heart is already liked', async () => {
    fakeServer('details', {likeCount: 2, likedByMe: true});

    const tree = await renderScreen(<PostDetailsScreen />);
    expect(heart(tree).props.icon).toBe('heart');

    await tapHeart(tree, 'heart-outline');

    expect(mockDelete).toHaveBeenCalledWith('/api/posts/post-1/like');
    expect(mockPost).not.toHaveBeenCalled();
    expect(heart(tree).props.icon).toBe('heart-outline');
    expect(likeCount(tree)).toBe(1);
  });

  it('rolls the optimistic update back when the request fails', async () => {
    fakeServer('details', {likeCount: 5, likedByMe: true});
    const pending = deferred();
    // Never lands, so the fake server keeps answering with the original post.
    mockDelete.mockReturnValue(pending.promise);

    const tree = await renderScreen(<PostDetailsScreen />);

    // Tap: the heart empties and the count drops before the server answers.
    await tapHeart(tree, 'heart-outline');
    expect(heart(tree).props.icon).toBe('heart-outline');
    expect(likeCount(tree)).toBe(4);

    pending.reject(new Error('404: Post not found'));
    await heartSettles(tree, 'heart');

    expect(heart(tree).props.icon).toBe('heart');
    expect(likeCount(tree)).toBe(5);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('refetches the post once the like settles, so it converges on the server', async () => {
    fakeServer('details', {likeCount: 1, likedByMe: false});

    const tree = await renderScreen(<PostDetailsScreen />);
    const getsBeforeTap = mockGet.mock.calls.length;

    await tapHeart(tree, 'heart');
    await flushUntil(() => mockGet.mock.calls.length > getsBeforeTap);

    expect(mockGet.mock.calls.length).toBeGreaterThan(getsBeforeTap);
    expect(heart(tree).props.icon).toBe('heart');
    expect(likeCount(tree)).toBe(2);
  });

  // Unlike the feed, the details payload DOES carry the real comments array, and
  // the badge counts it. This is the correct source here — do not "fix" it to
  // commentCount.
  it('counts the real comments array, not the cached commentCount', async () => {
    const comment = (id: string) => ({
      id,
      postId: 'post-1',
      userId: 'author-1',
      content: 'good post',
      createdAt: new Date().toISOString(),
    });
    fakeServer(
      'details',
      // A deliberately stale cache: the array is the truth on this screen.
      {likeCount: 0, likedByMe: false, commentCount: 99},
      [comment('c1'), comment('c2'), comment('c3')],
    );

    const tree = await renderScreen(<PostDetailsScreen />);

    expect(actions(tree).commentCount).toBe(3);
  });
});
