jest.mock('./serverStore', () => ({
  getActiveServer: () => 'https://example.test',
}));

import {fetchTos} from './tosApi';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('fetchTos', () => {
  it("GETs the active server's /TOS.md and returns the markdown text", async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('# TERMS OF SERVICE'),
    });
    globalThis.fetch = mockFetch as any;
    await expect(fetchTos()).resolves.toBe('# TERMS OF SERVICE');
    expect(mockFetch).toHaveBeenCalledWith('https://example.test/TOS.md');
  });
  it('throws on a non-200 response', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({ok: false, status: 404}) as any;
    await expect(fetchTos()).rejects.toThrow('404');
  });
  it('propagates network errors', async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('Network request failed')) as any;
    await expect(fetchTos()).rejects.toThrow('Network request failed');
  });
  it('throws on empty content (a blank ToS must not be renderable as accepted terms)', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({ok: true, text: () => Promise.resolve('  ')}) as any;
    await expect(fetchTos()).rejects.toThrow('empty');
  });
});
