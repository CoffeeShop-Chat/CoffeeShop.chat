import React from 'react';
import {Alert} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, SegmentedButtons} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import EditProfileScreen from './EditProfileScreen';
import LocationSelector from '@components/LocationSelector';

// Pins the v1.2 founder-feedback fixes for EditProfile:
//  - issue 6: age/gender are SELECT-only (SegmentedButtons), a legacy free-form
//    value renders unselected, and an untouched legacy value is never re-sent
//    (which would 400 against the server's new enum validation);
//  - issue 8: Save is dirty-gated and location is part of the comparison, so a
//    location-only edit enables Save. Bio is optional and the interests floor
//    drops to 2, matching onboarding.

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPut = jest.fn();
const mockPatch = jest.fn();
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => mockGet(...a),
    post: (...a: unknown[]) => mockPost(...a),
    put: (...a: unknown[]) => mockPut(...a),
    patch: (...a: unknown[]) => mockPatch(...a),
  },
}));
let mockUser: Record<string, unknown> = {id: 'u1', username: 'me'};
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: mockUser, setUser: jest.fn()}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
}));
// EditProfileScreen → LocationSelector pulls in these native modules as
// untransformed ESM (Jest can't parse them) — mock them like the sibling suites.
jest.mock('react-native-geolocation-service', () => ({getCurrentPosition: jest.fn()}));
jest.mock('react-native-permissions', () => ({
  request: jest.fn(),
  PERMISSIONS: {ANDROID: {ACCESS_FINE_LOCATION: 'fine'}},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied'},
}));

type Tree = renderer.ReactTestRenderer;

async function renderScreen(): Promise<{tree: Tree; queryClient: QueryClient}> {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {retry: false, gcTime: 0},
      mutations: {retry: false, gcTime: 0},
    },
  });
  let tree!: Tree;
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={queryClient}>
        <PaperProvider theme={cafeLightTheme}>
          <EditProfileScreen />
        </PaperProvider>
      </QueryClientProvider>,
    );
  });
  return {tree, queryClient};
}

// The demographics controls render as two SegmentedButtons rows each (a long
// list wrapped across rows). Find the row that actually holds a given option.
function segmentWithOption(tree: Tree, optionValue: string) {
  return tree.root
    .findAllByType(SegmentedButtons)
    .find(s =>
      (s.props.buttons as Array<{value: string}>).some(b => b.value === optionValue),
    )!;
}

const saveButton = (tree: Tree) => tree.root.findByProps({testID: 'edit-profile-save'});

const changeLocation = async (tree: Tree, loc: Record<string, unknown>) => {
  await act(async () => {
    tree.root.findByType(LocationSelector).props.onChange(loc);
  });
};

// Let the awaited PUT → PATCH → GET mutation chain settle before asserting.
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

async function teardown(tree: Tree, queryClient: QueryClient) {
  await act(async () => {
    tree.unmount();
    queryClient.clear();
  });
}

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockGet.mockResolvedValue({});
  mockPut.mockResolvedValue({});
  mockPatch.mockResolvedValue({});
});

afterEach(() => {
  jest.restoreAllMocks();
  mockGet.mockReset();
  mockPost.mockReset();
  mockPut.mockReset();
  mockPatch.mockReset();
  mockUser = {id: 'u1', username: 'me'};
});

describe('EditProfileScreen — dirty-based Save + SELECT-only demographics', () => {
  it('enables Save on a location-only edit and fires the location PATCH (issue 8)', async () => {
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: 'A stored bio safely beyond the twenty character floor.',
      ageRange: '18-25',
      gender: 'Male',
      interests: ['Technology', 'Sports', 'Gaming'],
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockGet.mockResolvedValue(mockUser);
    const {tree, queryClient} = await renderScreen();

    // Nothing changed yet → Save disabled.
    expect(saveButton(tree).props.disabled).toBe(true);

    // Change ONLY the location.
    await changeLocation(tree, {type: 'city', city: 'Sylhet', country: 'Bangladesh'});
    expect(saveButton(tree).props.disabled).toBe(false);

    await act(async () => {
      saveButton(tree).props.onPress();
    });
    await flush();

    // Profile PUT carries only the always-sent fields (age/gender unchanged).
    expect(mockPut).toHaveBeenCalledWith('/api/users/profile', {
      bio: 'A stored bio safely beyond the twenty character floor.',
      interests: ['Technology', 'Sports', 'Gaming'],
    });
    // Location PATCH fired with the new city.
    expect(mockPatch).toHaveBeenCalledWith('/api/users/me', {
      city: 'Sylhet',
      country: 'Bangladesh',
    });
    await teardown(tree, queryClient);
  });

  it('saves a profile with an empty bio (bio is no longer required)', async () => {
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: '',
      ageRange: '26-35',
      gender: 'Female',
      interests: ['Music', 'Art', 'Travel'],
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockGet.mockResolvedValue(mockUser);
    const {tree, queryClient} = await renderScreen();

    // Make an unrelated change so the form is dirty.
    await changeLocation(tree, {type: 'city', city: 'Sylhet', country: 'Bangladesh'});
    expect(saveButton(tree).props.disabled).toBe(false);

    await act(async () => {
      saveButton(tree).props.onPress();
    });
    await flush();

    // Empty bio does not block the save; it is sent through as ''.
    expect(mockPut).toHaveBeenCalledWith('/api/users/profile', {
      bio: '',
      interests: ['Music', 'Art', 'Travel'],
    });
    await teardown(tree, queryClient);
  });

  it('renders a legacy raw age unselected and omits it from an untouched save', async () => {
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: 'A stored bio safely beyond the twenty character floor.',
      ageRange: '25', // legacy free-form
      gender: 'attack helicopter', // legacy free-text
      interests: ['Technology', 'Sports', 'Gaming'],
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockGet.mockResolvedValue(mockUser);
    const {tree, queryClient} = await renderScreen();

    // The raw value passes through as the control value but matches no segment.
    const ageSeg = segmentWithOption(tree, '18-25');
    expect(ageSeg.props.value).toBe('25');
    expect(
      (ageSeg.props.buttons as Array<{value: string}>).map(b => b.value),
    ).not.toContain('25');

    // Make an unrelated change so Save fires without touching age/gender.
    await changeLocation(tree, {type: 'city', city: 'Sylhet', country: 'Bangladesh'});
    await act(async () => {
      saveButton(tree).props.onPress();
    });
    await flush();

    const putBody = mockPut.mock.calls[0][1];
    expect('ageRange' in putBody).toBe(false);
    expect('gender' in putBody).toBe(false);
    expect(putBody).toEqual({
      bio: 'A stored bio safely beyond the twenty character floor.',
      interests: ['Technology', 'Sports', 'Gaming'],
    });
    await teardown(tree, queryClient);
  });

  it('sends the enum value once an age bucket is selected', async () => {
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: 'A stored bio safely beyond the twenty character floor.',
      ageRange: '25', // legacy free-form
      gender: 'Male',
      interests: ['Technology', 'Sports', 'Gaming'],
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockGet.mockResolvedValue(mockUser);
    const {tree, queryClient} = await renderScreen();

    const ageSeg = segmentWithOption(tree, '18-25');
    await act(async () => {
      ageSeg.props.onValueChange('18-25');
    });
    expect(saveButton(tree).props.disabled).toBe(false);

    await act(async () => {
      saveButton(tree).props.onPress();
    });
    await flush();

    const putBody = mockPut.mock.calls[0][1];
    expect(putBody.ageRange).toBe('18-25');
    // gender ('Male') unchanged → still omitted.
    expect('gender' in putBody).toBe(false);
    await teardown(tree, queryClient);
  });

  it('clears a set gender back to unspecified via the Skip segment', async () => {
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: 'A stored bio safely beyond the twenty character floor.',
      ageRange: '18-25',
      gender: 'Male',
      interests: ['Technology', 'Sports', 'Gaming'],
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockGet.mockResolvedValue(mockUser);
    const {tree, queryClient} = await renderScreen();

    const genderSeg = segmentWithOption(tree, 'Male');
    await act(async () => {
      genderSeg.props.onValueChange(''); // the "Skip" segment
    });
    await act(async () => {
      saveButton(tree).props.onPress();
    });
    await flush();

    const putBody = mockPut.mock.calls[0][1];
    expect(putBody.gender).toBe('');
    await teardown(tree, queryClient);
  });

  it('lets a 2-interest profile save (interests floor is 2, matching onboarding)', async () => {
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: 'A stored bio safely beyond the twenty character floor.',
      ageRange: '18-25',
      gender: 'Male',
      interests: ['Technology', 'Sports'], // exactly 2
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockGet.mockResolvedValue(mockUser);
    const {tree, queryClient} = await renderScreen();

    await changeLocation(tree, {type: 'city', city: 'Sylhet', country: 'Bangladesh'});
    expect(saveButton(tree).props.disabled).toBe(false);

    await act(async () => {
      saveButton(tree).props.onPress();
    });
    await flush();

    expect(mockPut).toHaveBeenCalledWith('/api/users/profile', {
      bio: 'A stored bio safely beyond the twenty character floor.',
      interests: ['Technology', 'Sports'],
    });
    await teardown(tree, queryClient);
  });
});
