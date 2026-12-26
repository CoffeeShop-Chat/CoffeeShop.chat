const fetchMock = jest.fn();
(globalThis as any).fetch = fetchMock;
let mockServer = 'https://coffeeshop.chat';
jest.mock('./serverStore', () => ({getActiveServer: () => mockServer}));

import {fetchSignupFull} from './signupStatusApi';

const reply = (body: unknown, ok = true) => ({ok, json: async () => body});

beforeEach(() => {
  fetchMock.mockReset();
  mockServer = 'https://coffeeshop.chat';
});

it('is true only for an explicit yes', async () => {
  fetchMock.mockResolvedValueOnce(reply({full: true}));
  expect(await fetchSignupFull()).toBe(true);
  fetchMock.mockResolvedValueOnce(reply({full: false}));
  expect(await fetchSignupFull()).toBe(false);
});

it('asks the active server, without credentials', async () => {
  mockServer = 'https://chat.example.org';
  fetchMock.mockResolvedValueOnce(reply({full: false}));
  await fetchSignupFull();
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe('https://chat.example.org/api/signup/status');
  expect(options.credentials).toBeUndefined();
});

it('never rejects: an older server, a bad reply or no network all mean "no notice"', async () => {
  fetchMock.mockResolvedValueOnce(reply({message: 'Not found'}, false));
  expect(await fetchSignupFull()).toBe(false);
  fetchMock.mockResolvedValueOnce(reply({full: 'yes'}));
  expect(await fetchSignupFull()).toBe(false);
  fetchMock.mockResolvedValueOnce({ok: true, json: async () => { throw new Error('not json'); }});
  expect(await fetchSignupFull()).toBe(false);
  fetchMock.mockRejectedValueOnce(new Error('Network request failed'));
  expect(await fetchSignupFull()).toBe(false);
});
