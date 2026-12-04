const mockPost = jest.fn().mockResolvedValue({user: {id: 'u1', username: 'brew_fox'}});
jest.mock('./apiClient', () => ({
  apiClient: {
    post: (...a: any[]) => mockPost(...a),
  },
}));

import {authApi} from './authApi';

beforeEach(() => {
  mockPost.mockClear().mockResolvedValue({user: {id: 'u1', username: 'brew_fox'}});
});

describe('authApi.createAnonymousUser', () => {
  it('POSTs /api/users/anonymous with ageAttested and lookingFor mapped to bio', async () => {
    await authApi.createAnonymousUser({
      username: 'brew_fox',
      ageRange: '26-35',
      gender: 'male',
      lookingFor: 'coffee chats',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'brew_fox',
      ageRange: '26-35',
      gender: 'male',
      bio: 'coffee chats',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
      inviteCode: undefined,
      latitude: undefined,
      longitude: undefined,
      country: undefined,
      city: undefined,
    });
  });

  it('omits undefined optionals but always sends ageAttested', async () => {
    await authApi.createAnonymousUser({
      username: 'quiet_owl',
      interests: ['Music', 'Art'],
      ageAttested: true,
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'quiet_owl',
      ageRange: undefined,
      gender: undefined,
      bio: undefined,
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: undefined,
      latitude: undefined,
      longitude: undefined,
      country: undefined,
      city: undefined,
    });
  });

  it('returns the user from the response body', async () => {
    const user = await authApi.createAnonymousUser({
      username: 'brew_fox',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
    });
    expect(user).toEqual({id: 'u1', username: 'brew_fox'});
  });

  it('propagates server errors (e.g. 409 duplicate username)', async () => {
    mockPost.mockRejectedValueOnce(new Error('409: Username already taken'));
    await expect(
      authApi.createAnonymousUser({
        username: 'taken_name',
        interests: ['Coffee', 'Tech'],
        ageAttested: true,
      }),
    ).rejects.toThrow('409: Username already taken');
  });

  it('includes inviteCode in the body when provided (closed-beta gate)', async () => {
    await authApi.createAnonymousUser({
      username: 'gated_fox',
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: 'ABCD-1234',
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'gated_fox',
      ageRange: undefined,
      gender: undefined,
      bio: undefined,
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: 'ABCD-1234',
      latitude: undefined,
      longitude: undefined,
      country: undefined,
      city: undefined,
    });
  });

  it('includes location fields when provided; omits them when absent', async () => {
    await authApi.createAnonymousUser({
      username: 'located_fox',
      interests: ['Music', 'Art'],
      ageAttested: true,
      latitude: 23.8103,
      longitude: 90.4125,
      country: 'Bangladesh',
      city: 'Dhaka',
    });
    expect(mockPost).toHaveBeenCalledWith('/api/users/anonymous', {
      username: 'located_fox',
      ageRange: undefined,
      gender: undefined,
      bio: undefined,
      interests: ['Music', 'Art'],
      ageAttested: true,
      inviteCode: undefined,
      latitude: 23.8103,
      longitude: 90.4125,
      country: 'Bangladesh',
      city: 'Dhaka',
    });
  });

  it('sends the join-proof position separately from the profile location', async () => {
    await authApi.createAnonymousUser({
      username: 'walk_in',
      interests: ['Coffee', 'Tech'],
      ageAttested: true,
      joinLatitude: 23.8133,
      joinLongitude: 90.4125,
    });
    const body = mockPost.mock.calls[0][1];
    expect(body.joinLatitude).toBe(23.8133);
    expect(body.joinLongitude).toBe(90.4125);
    expect(body.latitude).toBeUndefined();
    expect(body.longitude).toBeUndefined();
  });
});
