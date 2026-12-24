// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fetchSourceLink, sourceLinkFrom } from '../../client/src/lib/sourceLink';
import { SourceCodeLink } from '../../client/src/components/marketing/SourceCodeLink';

afterEach(() => { vi.unstubAllGlobals(); });

// The website's footer says where this server's source code is (the code is
// AGPL). The address comes from the server, so a modified server points at its
// own code; anything that is not a plain https address counts as no link.
describe('sourceLinkFrom', () => {
  it('gives the address and its host', () => {
    expect(sourceLinkFrom({ links: { source: 'https://github.com/CoffeeShop-Chat/CoffeeShop.chat' } })).toEqual({
      url: 'https://github.com/CoffeeShop-Chat/CoffeeShop.chat',
      host: 'github.com',
    });
  });

  it('is null for no link, or one that could mislead', () => {
    for (const info of [
      null, undefined, {}, { links: {} }, { links: { source: null } },
      { links: { source: 'http://github.com/x' } },
      { links: { source: ['java', 'script:alert(1)'].join('') } },
      { links: { source: 'https://user:pass@github.com/x' } },
      { links: { source: 'https://localhost/x' } },
      { links: { source: `https://github.com/${'a'.repeat(300)}` } },
      { links: { source: 42 } },
    ]) {
      expect(sourceLinkFrom(info)).toBeNull();
    }
  });
});

describe('fetchSourceLink', () => {
  it('asks the public server-info endpoint', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ links: { source: 'https://git.example.org/cafe' } })));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchSourceLink()).toEqual({ url: 'https://git.example.org/cafe', host: 'git.example.org' });
    expect(fetchMock).toHaveBeenCalledWith('/api/server-info');
  });

  it('never rejects: any failure means no link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    expect(await fetchSourceLink()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>')));
    expect(await fetchSourceLink()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await fetchSourceLink()).toBeNull();
  });
});

describe('SourceCodeLink', () => {
  let root: Root;
  let container: HTMLElement;
  const mount = async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(SourceCodeLink)); });
    await act(async () => { await Promise.resolve(); });
  };
  afterEach(async () => { await act(async () => root?.unmount()); });

  it('links to the source in a new tab and names the licence', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ links: { source: 'https://github.com/CoffeeShop-Chat/CoffeeShop.chat' } }))));
    await mount();
    const link = container.querySelector('a[data-testid="link-source-code"]') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://github.com/CoffeeShop-Chat/CoffeeShop.chat');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.textContent).toContain('Source code');
    expect(container.textContent).toContain('AGPL-3.0');
  });

  it('shows nothing when the server gives no link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ links: { source: null } }))));
    await mount();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toBe('');
  });
});
