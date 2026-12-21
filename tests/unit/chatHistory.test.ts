import { afterEach, expect, it, vi } from 'vitest';
import { readChatHistory } from '@/lib/chatHistory';
import { apiRequest, ApiError } from '@/lib/queryClient';

vi.mock('@/lib/queryClient', () => ({
  apiRequest: vi.fn(),
  ApiError: class extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
}));
const api = vi.mocked(apiRequest);
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });

function stallOnce() {
  api.mockImplementationOnce((_method, _url, _body, signal) => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
}

it('replaces a stalled refresh once, only with a GET for the same peer', async () => {
  vi.useFakeTimers();
  stallOnce();
  api.mockResolvedValueOnce(Response.json([{ id: 'recovered' }]));
  const result = readChatHistory('peer', new AbortController().signal, true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await result).toEqual([{ id: 'recovered' }]);
  expect(api.mock.calls.map(([method, path]) => [method, path])).toEqual([
    ['GET', '/api/messages/peer'], ['GET', '/api/messages/peer'],
  ]);
});

it('never restarts a cancelled history query', async () => {
  const controller = new AbortController();
  stallOnce();
  const result = readChatHistory('peer', controller.signal, true);
  controller.abort();
  await expect(result).rejects.toThrow('aborted');
  expect(api).toHaveBeenCalledOnce();
});

it.each([401, 403, 429, 502, 504])('bounds attempts on HTTP %i', async status => {
  const failure = new ApiError(status, 'failed');
  api.mockRejectedValue(failure);
  await expect(readChatHistory('peer', new AbortController().signal, true)).rejects.toBe(failure);
  expect(api).toHaveBeenCalledTimes(status >= 500 ? 2 : 1);
});
