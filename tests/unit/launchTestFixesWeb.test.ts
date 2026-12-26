import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { commentErrorMessage } from '../../client/src/lib/commentError';
import { LOCATION_PRIVACY_LINE } from '../../client/src/lib/locationCopy';

const read = (file: string) => readFileSync(resolve(__dirname, '../..', file), 'utf8');

// Findings of the three-way launch test on 2026-12-25 that live in the website.

describe('the line under the sign-up location choice', () => {
  it('no longer claims the location stays on the device or is hashed', () => {
    for (const file of ['client/src/components/onboarding/OnboardingFlow.tsx', 'client/src/components/onboarding/SignupHold.tsx']) {
      const source = read(file);
      expect(source).not.toMatch(/stays on your device|hashed before/);
      expect(source).toContain('{LOCATION_PRIVACY_LINE}');
    }
    expect(LOCATION_PRIVACY_LINE).not.toMatch(/stays on your device|hashed/);
  });

  it('says what the server really does: rounds to 0.001° before saving', () => {
    expect(LOCATION_PRIVACY_LINE).toContain('rounded to about 100 m before it is saved');
    // 0.001° of latitude is about 111 m; the sentence and the code must agree.
    expect(read('server/routes.ts')).toMatch(/function roundCoordinate\(coord: number\): number \{\s*return Math\.round\(coord \* 1000\) \/ 1000;/);
  });
});

describe('a reply the server refuses', () => {
  it('shows the server\'s own sentence', () => {
    expect(commentErrorMessage(new Error('Links are available after your first day.'))).toBe('Links are available after your first day.');
  });

  it('falls back to a plain sentence for anything that is not one', () => {
    const fallback = 'Your reply was not posted. Try again in a moment.';
    for (const error of [new Error(''), new Error('500: Internal Server Error'), new Error('<html>bad gateway</html>'), new Error('x'.repeat(300)), 'nope', null]) {
      expect(commentErrorMessage(error)).toBe(fallback);
    }
  });

  it('is wired to the reply box: a failure raises a toast', () => {
    expect(read('client/src/components/feed/PostItem.tsx')).toMatch(/onError: \(error\) => toast\(\{ title: "Reply not posted", description: commentErrorMessage\(error\)/);
  });
});

describe('a duel that awaits you', () => {
  it('the screen says who challenged whom', () => {
    const page = read('client/src/pages/duels.tsx');
    expect(page).toContain('{mine ? `You challenged ${oppName}.` : `${oppName} challenged you.`}');
    expect(page).toContain('{mine ? "Play your turn" : "Accept & play"}');
  });
});
