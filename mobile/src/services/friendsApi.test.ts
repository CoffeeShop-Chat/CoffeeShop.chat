const mockGet = jest.fn().mockResolvedValue({});
const mockPost = jest.fn().mockResolvedValue({});
const mockDelete = jest.fn().mockResolvedValue({});
jest.mock('./apiClient', () => ({
  apiClient: {
    get: (...a: any[]) => mockGet(...a),
    post: (...a: any[]) => mockPost(...a),
    delete: (...a: any[]) => mockDelete(...a),
  },
}));

import {friendsApi} from './friendsApi';

beforeEach(() => {
  mockGet.mockClear().mockResolvedValue({});
  mockPost.mockClear().mockResolvedValue({});
  mockDelete.mockClear().mockResolvedValue({});
});

describe('friendsApi', () => {
  it('list() GETs /api/friends', async () => {
    await friendsApi.list();
    expect(mockGet).toHaveBeenCalledWith('/api/friends');
  });

  it('requests() GETs /api/friends/requests', async () => {
    await friendsApi.requests();
    expect(mockGet).toHaveBeenCalledWith('/api/friends/requests');
  });

  it('status(userId) GETs /api/friends/status/:userId', async () => {
    await friendsApi.status('u9');
    expect(mockGet).toHaveBeenCalledWith('/api/friends/status/u9');
  });

  it('send(addresseeId) POSTs /api/friends/requests with {addresseeId}', async () => {
    await friendsApi.send('u2');
    expect(mockPost).toHaveBeenCalledWith('/api/friends/requests', {
      addresseeId: 'u2',
    });
  });

  it('accept(userId) POSTs /api/friends/requests/:userId/accept', async () => {
    await friendsApi.accept('u3');
    expect(mockPost).toHaveBeenCalledWith('/api/friends/requests/u3/accept');
  });

  it('decline(userId) POSTs /api/friends/requests/:userId/decline', async () => {
    await friendsApi.decline('u4');
    expect(mockPost).toHaveBeenCalledWith('/api/friends/requests/u4/decline');
  });

  it('remove(userId) DELETEs /api/friends/:userId', async () => {
    await friendsApi.remove('u5');
    expect(mockDelete).toHaveBeenCalledWith('/api/friends/u5');
  });
});
