/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { summaryFromStored } from '../../client/src/lib/ratingDisplay';
import { ClickableStarRating } from '../../client/src/components/clickable-star-rating';

// Each card in the people list asked the server for that person's rating: one
// visit with 26 people sent 24 requests (measured 2026-12-26). The list's own
// payload already carries `averageRating` and `ratingCount`.

describe('summaryFromStored', () => {
  it('turns the stored average (stars x 100) into stars, once', () => {
    expect(summaryFromStored({ averageRating: 450, ratingCount: 12 })).toEqual({ rating: 4.5, count: 12 });
    expect(summaryFromStored({ averageRating: 500, ratingCount: 1 })).toEqual({ rating: 5, count: 1 });
  });

  it('is "no ratings" for a count of zero, whatever the stored average says', () => {
    expect(summaryFromStored({ averageRating: 0, ratingCount: 0 })).toEqual({ rating: null, count: 0 });
    expect(summaryFromStored({ averageRating: 500, ratingCount: 0 })).toEqual({ rating: null, count: 0 });
    expect(summaryFromStored({ averageRating: null, ratingCount: 0 })).toEqual({ rating: null, count: 0 });
  });

  it('is undefined when the row does not carry the fields, so the card asks as before', () => {
    expect(summaryFromStored({})).toBeUndefined();
    expect(summaryFromStored({ averageRating: 450 })).toBeUndefined();
    expect(summaryFromStored({ averageRating: null, ratingCount: 3 })).toBeUndefined();
    expect(summaryFromStored({ averageRating: 450, ratingCount: null })).toBeUndefined();
  });
});

describe('ClickableStarRating', () => {
  let root: Root | undefined;
  let container: HTMLDivElement;
  let requests: string[];

  const settle = async () => {
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };

  const card = (userId: string, summary?: { rating: number | null; count: number }) =>
    React.createElement(ClickableStarRating, { key: userId, userId, currentUserId: 'me', showCount: false, size: 'sm', summary });

  async function show(...cards: React.ReactElement[]) {
    await act(async () => {
      root?.render(React.createElement(QueryClientProvider, { client: new QueryClient() }, ...cards));
    });
    await settle();
  }

  const label = (userId: string) => container.querySelector(`[data-testid="rating-display-${userId}"]`)?.textContent;

  beforeEach(() => {
    vi.stubGlobal('React', React);
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    requests = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input));
      return new Response(JSON.stringify({ rating: 3, count: 2 }), { headers: { 'content-type': 'application/json' } });
    }));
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

  it('shows the rating it was given without asking the server', async () => {
    await show(card('u1', { rating: 4.5, count: 12 }));

    expect(label('u1')).toBe('4.5');
    expect(requests).toEqual([]);
  });

  it('shows "No ratings yet" for a given count of zero, without asking', async () => {
    await show(card('u1', { rating: null, count: 0 }));

    expect(label('u1')).toBe('No ratings yet');
    expect(requests).toEqual([]);
  });

  it('sends no request at all for a whole list that carries its ratings', async () => {
    const people = Array.from({ length: 24 }, (_, i) => card(`u${i}`, { rating: 4, count: i + 1 }));
    await show(...people);

    expect(container.querySelectorAll('[data-testid^="rating-display-"]')).toHaveLength(24);
    expect(requests).toEqual([]);
  });

  it('follows the list when it brings a new rating', async () => {
    await show(card('u1', { rating: null, count: 0 }));
    await show(card('u1', { rating: 5, count: 1 }));

    expect(label('u1')).toBe('5.0');
    expect(requests).toEqual([]);
  });

  it('still asks once when no rating was given (the chat header)', async () => {
    await show(card('u1'));

    expect(requests).toEqual(['/api/users/u1/rating']);
    expect(label('u1')).toBe('3.0');
  });
});

describe('the people list', () => {
  it('hands each card the rating from its own row', () => {
    const tab = readFileSync('client/src/components/users/ActiveUsersTab.tsx', 'utf8');
    expect(tab).toContain('summary={summaryFromStored(activeUser)}');
  });
});
