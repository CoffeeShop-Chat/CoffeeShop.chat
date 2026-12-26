// The server's "are you a person?" check (Cloudflare Turnstile), without any
// native import so it can be tested on its own. Turnstile has no app version:
// the app shows the server's own /human-check page in a web view, and that page
// hands back a one-use token.

export type HumanCheckProblem = 'cancelled' | 'failed';

export class HumanCheckError extends Error {
  constructor(public reason: HumanCheckProblem) {
    super(
      reason === 'cancelled'
        ? 'Sign-up was cancelled.'
        : "The check didn't work this time. Check your connection and try again.",
    );
    this.name = 'HumanCheckError';
  }
}

export type HumanCheckMessage = {type: 'token'; token: string} | {type: 'error'};

/** What the page said, or null for anything it did not say or we do not know. */
export function readHumanCheckMessage(
  data: string,
  pageUrl: string,
  server: string,
): HumanCheckMessage | null {
  // iOS reports the page's full address, Android only its origin ("https://host").
  if (pageUrl !== server && !pageUrl.startsWith(`${server}/`)) {
    return null;
  }
  try {
    const message = JSON.parse(data);
    if (message?.type === 'error') {
      return {type: 'error'};
    }
    if (message?.type === 'token' && typeof message.token === 'string' && message.token) {
      return {type: 'token', token: message.token};
    }
  } catch {
    // Not ours.
  }
  return null;
}

/** Where the web view may go: the server itself and Cloudflare's check. */
export function humanCheckOrigins(server: string): string[] {
  return [server, 'https://challenges.cloudflare.com', 'about:blank', 'about:srcdoc'];
}
