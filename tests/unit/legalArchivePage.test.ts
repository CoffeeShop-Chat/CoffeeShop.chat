/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { existsSync, readFileSync } from 'node:fs';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LegalArchive from '../../client/src/pages/legal-archive';

// The Terms and the Privacy Policy both say "versions are archived at
// /legal/archive". Until 2026-12-26 that address showed the app's 404 page: the
// files were there, but no page rendered them.

const APP_SHELL = '<!DOCTYPE html><html><head><title>Coffee Shop</title></head><body><div id="root"></div></body></html>';

/** Answers like the server: files under client/public as they are, the app's page for anything else. */
function serverFetch(calls: string[] = []) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === '/api/server-info') return new Response('{}', { headers: { 'content-type': 'application/json' } });
    const file = `client/public${url}`;
    if (url.endsWith('.md') && existsSync(file)) {
      return new Response(readFileSync(file, 'utf8'), { headers: { 'content-type': 'text/markdown; charset=UTF-8' } });
    }
    return new Response(APP_SHELL, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  });
}

let root: Root | undefined;
let container: HTMLDivElement;

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

/** Renders the two archive routes exactly as App.tsx declares them, at `path`. */
async function open(path: string) {
  const { hook } = memoryLocation({ path });
  await act(async () => {
    root?.render(
      React.createElement(Router, { hook },
        React.createElement(Switch, null,
          React.createElement(Route, { path: '/legal/archive', component: LegalArchive }),
          React.createElement(Route, { path: '/legal/archive/:name', component: LegalArchive }),
          React.createElement(Route, null, React.createElement('p', { 'data-testid': 'app-404' }, 'PAGE · 404')),
        ),
      ),
    );
  });
  await settle();
}

const article = () => container.querySelector('article');
const hrefs = () => [...container.querySelectorAll('article a')].map((a) => a.getAttribute('href'));

beforeEach(() => {
  vi.stubGlobal('React', React);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container.remove();
  vi.unstubAllGlobals();
});

describe('the policy archive page', () => {
  it('lists the past versions at /legal/archive', async () => {
    vi.stubGlobal('fetch', serverFetch());
    await open('/legal/archive');

    expect(container.querySelector('[data-testid="app-404"]')).toBeNull();
    expect(article()?.querySelector('h1')?.textContent).toBe('Legal document archive');
    expect(article()?.textContent).toContain('Terms of Service — Beta 1.0 (2026-06-13)');
  });

  it('answers the address with a trailing slash too', async () => {
    vi.stubGlobal('fetch', serverFetch());
    await open('/legal/archive/');

    expect(container.querySelector('[data-testid="app-404"]')).toBeNull();
    expect(article()?.querySelector('h1')?.textContent).toBe('Legal document archive');
  });

  it('links each version to its rendered page, and the current documents to theirs', async () => {
    vi.stubGlobal('fetch', serverFetch());
    await open('/legal/archive');

    const links = hrefs();
    expect(links).toContain('/legal/archive/TOS-beta-1.0_2026-06-13');
    expect(links).toContain('/legal/archive/PRIVACY-beta-1.3.2_2026-12-31');
    expect(links).toEqual(expect.arrayContaining(['/terms', '/privacy', '/child-safety']));
    expect(links.filter((href) => href?.endsWith('.md'))).toEqual([]);
  });

  it('opens every version the index lists', async () => {
    vi.stubGlobal('fetch', serverFetch());
    await open('/legal/archive');
    const versions = hrefs().filter((href): href is string => !!href && href.startsWith('/legal/archive/'));
    expect(versions.length).toBeGreaterThanOrEqual(16);

    for (const href of versions) {
      await act(async () => { root?.unmount(); });
      root = createRoot(container);
      await open(href);
      expect(container.querySelector('[data-testid="archive-missing"]'), href).toBeNull();
      expect(article()?.querySelector('h1'), href).not.toBeNull();
    }
  });

  it('says a past version is a past version and offers the way back', async () => {
    vi.stubGlobal('fetch', serverFetch());
    await open('/legal/archive/TOS-beta-1.0_2026-06-13');

    expect(article()?.textContent).toContain('TERMS OF SERVICE');
    const note = container.querySelector('[data-testid="archive-past-version"]');
    expect(note?.textContent).toMatch(/past version/i);
    expect(note?.querySelector('a[href="/legal/archive"]')).not.toBeNull();
    expect(note?.querySelector('a[href="/terms"]')).not.toBeNull();
  });

  it('shows a plain message, not the app markup, for a version that does not exist', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', serverFetch(calls));
    await open('/legal/archive/TOS-beta-9.9_2030-01-01');

    expect(calls).toContain('/legal/archive/TOS-beta-9.9_2030-01-01.md');
    expect(article()).toBeNull();
    expect(container.textContent).not.toContain('Coffee Shop</title>');
    expect(container.querySelector('[data-testid="archive-missing"]')?.textContent).toMatch(/could not be loaded/i);
    expect(container.querySelector('a[href="/legal/archive"]')).not.toBeNull();
  });

  it('never asks the server for a name that is not a plain file name', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', serverFetch(calls));
    await open('/legal/archive/..%2F..%2FTOS');

    expect(calls.filter((url) => url.endsWith('.md'))).toEqual([]);
    expect(container.querySelector('[data-testid="archive-missing"]')).not.toBeNull();
  });

  it('loads on "Try again" after a failed request', async () => {
    const working = serverFetch();
    let fail = true;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (fail && String(input).endsWith('.md')) throw new Error('offline');
      return working(input);
    }));
    await open('/legal/archive');
    expect(container.querySelector('[data-testid="archive-missing"]')).not.toBeNull();

    fail = false;
    const retry = container.querySelector('[data-testid="archive-retry"]') as HTMLButtonElement;
    await act(async () => { retry.click(); });
    await settle();

    expect(article()?.querySelector('h1')?.textContent).toBe('Legal document archive');
  });
});

describe('the archive in the app', () => {
  const app = readFileSync('client/src/App.tsx', 'utf8');

  it('has a route for the index and one for a version', () => {
    expect(app).toContain('<Route path="/legal/archive" component={LegalArchive} />');
    expect(app).toContain('<Route path="/legal/archive/:name" component={LegalArchive} />');
  });

  it('stays readable while an account is under review or banned, like the policies', () => {
    expect(app).toMatch(/isPolicyPage\(location\)/);
  });
});
