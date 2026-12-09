const mockPost = jest.fn();
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: {post: (...a: unknown[]) => mockPost(...a)},
}));
let mockDefault = true;
let mockInfo: unknown = null;
const mockLoadInfo = jest.fn();
jest.mock('./serverStore', () => ({
  isDefaultServer: () => mockDefault,
  loadActiveServerInfo: (...a: unknown[]) => mockLoadInfo(...a),
}));
let mockAppProject: string | null = 'app-project';
jest.mock('./appFirebase', () => ({appFirebaseProjectId: () => mockAppProject}));

import {
  pushAvailableOnActiveServer,
  registerPushToken,
  unregisterPushFromActiveServer,
} from './pushRegistration';

const infoWith = (pushProjectId: string | null) => ({
  features: {pushProjectId, beanEarning: false, voiceNotes: false},
});

beforeEach(async () => {
  mockPost.mockReset().mockResolvedValue({});
  await unregisterPushFromActiveServer(); // forget any token a previous test registered
  mockPost.mockClear();
  mockDefault = true;
  mockInfo = null;
  mockAppProject = 'app-project';
  mockLoadInfo.mockReset().mockImplementation(async () => mockInfo);
});

describe('pushAvailableOnActiveServer', () => {
  it('the default server: yes, without asking it anything', async () => {
    expect(await pushAvailableOnActiveServer()).toBe(true);
    expect(mockLoadInfo).not.toHaveBeenCalled();
  });

  it("another server: only when it sends through this app's Firebase project", async () => {
    mockDefault = false;
    mockInfo = infoWith('app-project');
    expect(await pushAvailableOnActiveServer()).toBe(true);
    mockInfo = infoWith('their-own-project');
    expect(await pushAvailableOnActiveServer()).toBe(false);
    mockInfo = infoWith(null);
    expect(await pushAvailableOnActiveServer()).toBe(false);
  });

  it('another server that could not be asked, or an app without Firebase: no', async () => {
    mockDefault = false;
    mockInfo = null;
    expect(await pushAvailableOnActiveServer()).toBe(false);
    mockInfo = infoWith('app-project');
    mockAppProject = null;
    expect(await pushAvailableOnActiveServer()).toBe(false);
  });
});

describe('registering and unregistering', () => {
  it('registers the token with the active server', async () => {
    await registerPushToken('device-token', true);
    expect(mockPost).toHaveBeenCalledWith(
      '/api/notifications/register',
      expect.objectContaining({fcmToken: 'device-token', platform: 'ios', deviceInfo: expect.any(Object)}),
    );
    await registerPushToken('device-token', false);
    expect(mockPost.mock.calls[1][1]).toEqual({fcmToken: 'device-token', platform: 'ios'});
  });

  it('unregisters the token it registered, once', async () => {
    await registerPushToken('device-token', false);
    mockPost.mockClear();
    await unregisterPushFromActiveServer();
    expect(mockPost).toHaveBeenCalledWith('/api/notifications/unregister', {fcmToken: 'device-token'});
    await unregisterPushFromActiveServer();
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it('does nothing when nothing was registered (or registering failed)', async () => {
    mockPost.mockRejectedValueOnce(new Error('500: boom'));
    await expect(registerPushToken('device-token', false)).rejects.toThrow('500: boom');
    mockPost.mockClear();
    await unregisterPushFromActiveServer();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('never throws, and does not wait more than three seconds for a server that does not answer', async () => {
    await registerPushToken('device-token', false);
    mockPost.mockRejectedValueOnce(new Error('Network request failed'));
    await expect(unregisterPushFromActiveServer()).resolves.toBeUndefined();

    await registerPushToken('device-token', false);
    jest.useFakeTimers();
    try {
      mockPost.mockReturnValueOnce(new Promise(() => {})); // never answers
      let done = false;
      const leaving = unregisterPushFromActiveServer().then(() => {
        done = true;
      });
      await Promise.resolve();
      expect(done).toBe(false);
      jest.advanceTimersByTime(3_000);
      await leaving;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
