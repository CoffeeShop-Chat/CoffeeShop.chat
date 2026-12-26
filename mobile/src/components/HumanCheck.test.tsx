import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';

const mockGet = jest.fn();
jest.mock('@services/apiClient', () => ({apiClient: {get: (...a: unknown[]) => mockGet(...a)}}));
jest.mock('@services/serverStore', () => ({getActiveServer: () => 'https://chat.example.org'}));

import {HumanCheckError, useHumanCheck} from './HumanCheck';

let api: ReturnType<typeof useHumanCheck>;
function Host() {
  api = useHumanCheck();
  return <>{api.element}</>;
}

let tree: renderer.ReactTestRenderer;
beforeEach(async () => {
  jest.useFakeTimers();
  mockGet.mockReset();
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <Host />
      </PaperProvider>,
    );
  });
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

const webViews = () => tree.root.findAll(n => (n.type as unknown) === 'WebView');
const PAGE = 'https://chat.example.org/human-check?theme=light';

/** The outcome comes back in a box: awaiting it directly would wait for the token itself. */
async function start() {
  const box: {outcome?: Promise<unknown>} = {};
  mockGet.mockResolvedValue({siteKey: 'site-key'});
  await act(async () => {
    box.outcome = api.getToken().catch(e => e);
  });
  return box as {outcome: Promise<unknown>};
}
const say = (message: object, url = PAGE) =>
  act(async () => {
    webViews()[0].props.onMessage({nativeEvent: {data: JSON.stringify(message), url}});
  });

describe('useHumanCheck', () => {
  it.each([
    ['the server has no check', () => mockGet.mockResolvedValue({siteKey: null})],
    ['the server is older and answers 404', () => mockGet.mockRejectedValue(new Error('404: Not found'))],
  ])('shows nothing and gives no token when %s', async (_name, arrange) => {
    arrange();
    let token: unknown = 'unset';
    await act(async () => {
      token = await api.getToken();
    });
    expect(token).toBeUndefined();
    expect(webViews()).toHaveLength(0);
  });

  // Found on the emulator 2026-12-26: matching the full address dropped every token on Android.
  it.each([
    ['iOS, which reports the full address', PAGE],
    ['Android, which reports the origin only', 'https://chat.example.org'],
  ])("shows the server's own page and returns its token on %s", async (_name, reported) => {
    const run = await start();
    expect(webViews()[0].props.source.uri).toBe(PAGE);
    await say({type: 'token', token: 'tok'}, reported);
    await expect(run.outcome).resolves.toBe('tok');
    expect(webViews()).toHaveLength(0);
  });

  it('ignores a token from any other page', async () => {
    const run = await start();
    await say({type: 'token', token: 'forged'}, 'https://chat.example.org.evil.test/human-check');
    await say({type: 'token', token: 'forged'}, 'https://challenges.cloudflare.com');
    expect(webViews()).toHaveLength(1);
    await say({type: 'token', token: 'real'});
    await expect(run.outcome).resolves.toBe('real');
  });

  it('reports a failed check, a cancel and a check that never answers', async () => {
    let run = await start();
    await say({type: 'error'});
    expect(((await run.outcome) as HumanCheckError).reason).toBe('failed');

    run = await start();
    const cancel = tree.root.findAll(
      n => n.props.testID === 'human-check-cancel' && typeof n.props.onPress === 'function',
    )[0];
    await act(async () => cancel.props.onPress());
    expect(((await run.outcome) as HumanCheckError).reason).toBe('cancelled');

    run = await start();
    await act(async () => {
      jest.advanceTimersByTime(90_000);
    });
    expect(((await run.outcome) as HumanCheckError).reason).toBe('failed');
  });
});
