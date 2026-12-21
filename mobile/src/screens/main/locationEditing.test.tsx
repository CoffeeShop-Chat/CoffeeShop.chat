import React from 'react';
import {Alert} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {Appbar, PaperProvider, Switch, TextInput, Text} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {CreatePostScreen} from './CreatePostScreen';
import EditProfileScreen, {buildLocationPatch} from './EditProfileScreen';
import type {LocationData} from '@components/LocationSelector';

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
// EditProfileScreen imports LocationSelector, which pulls in these two native
// modules as untransformed ESM (Jest can't parse them) — mock them the same way
// the sibling LocationSelector.test.tsx does.
jest.mock('react-native-geolocation-service', () => ({getCurrentPosition: jest.fn()}));
jest.mock('react-native-permissions', () => ({
  request: jest.fn(),
  PERMISSIONS: {ANDROID: {ACCESS_FINE_LOCATION: 'fine'}},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied'},
}));

const gps: LocationData = {type: 'gps', latitude: 36.77, longitude: -119.41};
const dhaka: LocationData = {type: 'city', city: 'Dhaka', country: 'Bangladesh'};
const none: LocationData = {type: 'none'};

describe('buildLocationPatch — the exact PATCH /api/users/me payloads', () => {
  it('gps sets coords and clears city/country', () => {
    expect(buildLocationPatch(gps, dhaka)).toEqual({
      latitude: 36.77, longitude: -119.41, city: null, country: null,
    });
  });
  it('city OMITS the coordinate keys entirely', () => {
    const patch = buildLocationPatch(dhaka, gps)!;
    expect(patch).toEqual({city: 'Dhaka', country: 'Bangladesh'});
    expect('latitude' in patch).toBe(false);
    expect('longitude' in patch).toBe(false);
  });
  it('none nulls all four fields', () => {
    expect(buildLocationPatch(none, dhaka)).toEqual({
      latitude: null, longitude: null, city: null, country: null,
    });
  });
  it('returns null when unchanged — no redundant write on unrelated edits', () => {
    expect(buildLocationPatch({...dhaka}, dhaka)).toBeNull();
    expect(buildLocationPatch({...gps}, gps)).toBeNull();
    expect(buildLocationPatch({type: 'none'}, none)).toBeNull();
  });
});

describe('CreatePostScreen destination', () => {
  it('shows the confirmed city and submits its version without coordinates', async () => {
    mockUser = {id: 'u1', username: 'me', city: 'Delhi', country: 'India', locationVersion: 'here'};
    mockPost.mockResolvedValueOnce({id: 'post'});
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const queryClient = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}, mutations: {retry: false, gcTime: Infinity}}});
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={queryClient}>
          <PaperProvider theme={cafeLightTheme}>
            <CreatePostScreen />
          </PaperProvider>
        </QueryClientProvider>,
      );
    });
    expect(tree.root.findAllByType(Switch)).toHaveLength(0);
    expect(tree.root.findAllByType(Text).some(t => t.props.children === 'Posting from Delhi, India')).toBe(true);
    await act(async () => tree.root.findByType(TextInput).props.onChangeText?.('hello'));
    await act(async () => { tree.root.findAllByType(Appbar.Action).find(action => action.props.icon === 'check')!.props.onPress?.({} as any); });
    expect(mockPost).toHaveBeenCalledWith('/api/posts', {content: 'hello', expectedLocationVersion: 'here'});
    alert.mockRestore();
    mockUser = {id: 'u1', username: 'me'};
    // Tear down like the sibling screen tests do — the autoFocus TextInput
    // schedules a Paper animation that otherwise fires after Jest teardown
    // ("import a file after the Jest environment has been torn down").
    await act(async () => {
      tree.unmount();
      queryClient.clear();
    });
  });
});

describe('EditProfileScreen save wiring', () => {
  it('saves via PUT /api/users/profile (the one real endpoint), omits an untouched legacy ageRange/gender, and skips the location PATCH when unchanged', async () => {
    // Found live on 2026-07-15: the old PUT /api/user + POST /api/users/interests
    // pair does not exist on the server — every mobile profile save 404'd on its
    // first request, which is also what masked the location bugs this suite pins.
    // Save is now dirty-gated, so we must edit *something* (the bio) before the
    // button will fire — and the untouched legacy ageRange "25" / gender must NOT
    // be re-sent (the server's enum validation would 400 the whole save).
    mockUser = {
      id: 'u1',
      username: 'me',
      bio: 'A bio comfortably past the twenty character floor.',
      ageRange: '25',
      gender: 'Male',
      interests: ['Technology', 'Sports', 'Gaming'],
      city: 'Dhaka',
      country: 'Bangladesh',
    };
    mockPut.mockResolvedValue({});
    mockGet.mockResolvedValue(mockUser);
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const queryClient = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}, mutations: {retry: false, gcTime: Infinity}}});
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={queryClient}>
          <PaperProvider theme={cafeLightTheme}>
            <EditProfileScreen />
          </PaperProvider>
        </QueryClientProvider>,
      );
    });
    // Edit the bio (the only Paper TextInput on the screen now that age/gender
    // are SegmentedButtons) so the form is dirty and Save is enabled.
    await act(async () => {
      tree.root
        .findByType(TextInput)
        .props.onChangeText('An updated bio safely beyond the twenty character floor.');
    });
    // Select the Save button by testID — LocationSelector also renders a Paper
    // Button (in GPS mode), so findAllByType(Button)[0] is not reliably the
    // "Save Changes" button; Paper's Button forwards testID to the root node.
    const saveButton = tree.root.findByProps({testID: 'edit-profile-save'});
    await act(async () => {
      saveButton.props.onPress();
    });
    // Only bio + interests are sent; the untouched legacy ageRange/gender are
    // omitted (they'd fail the server's enum validation).
    expect(mockPut).toHaveBeenCalledWith('/api/users/profile', {
      bio: 'An updated bio safely beyond the twenty character floor.',
      interests: ['Technology', 'Sports', 'Gaming'],
    });
    // Location selection untouched → no PATCH (change-detection at the screen level).
    expect(mockPatch).not.toHaveBeenCalled();
    await act(async () => {
      tree.unmount();
      queryClient.clear();
    });
    alertSpy.mockRestore();
    mockUser = {id: 'u1', username: 'me'};
    mockGet.mockReset();
    mockPut.mockReset();
  });
});
