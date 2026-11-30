/**
 * Content Security Policy (CSP) Utilities
 *
 * Provides helper functions for working with CSP nonces in the browser.
 */

/**
 * Retrieves the CSP nonce from the meta tag injected by the server.
 *
 * The server injects a meta tag like:
 * <meta name="csp-nonce" content="randomNonceValue">
 *
 * This nonce can be used to add to dynamically created script or style tags
 * to satisfy CSP requirements without using 'unsafe-inline'.
 *
 * @returns The nonce value if found, undefined otherwise
 *
 * @example
 * ```tsx
 * import { getNonce } from '@/lib/csp';
 *
 * // For inline style tags
 * <style nonce={getNonce()}>
 *   .my-class { color: red; }
 * </style>
 *
 * // For dynamically created script tags
 * const script = document.createElement('script');
 * script.nonce = getNonce();
 * script.textContent = 'console.log("hello")';
 * document.head.appendChild(script);
 * ```
 */
export function getNonce(): string | undefined {
  // Only run in browser environment
  if (typeof document === 'undefined') {
    return undefined;
  }

  // Query for the meta tag containing the nonce
  const metaTag = document.querySelector('meta[name="csp-nonce"]');

  if (!metaTag) {
    // No meta tag found - this might happen in development or if SSR changes
    console.warn('CSP nonce meta tag not found. Dynamic script/style tags may be blocked by CSP.');
    return undefined;
  }

  const nonce = metaTag.getAttribute('content');

  if (!nonce) {
    console.warn('CSP nonce meta tag found but has no content attribute.');
    return undefined;
  }

  return nonce;
}

/**
 * Creates a script element with the CSP nonce automatically applied.
 *
 * @param src - The source URL for the script (optional for inline scripts)
 * @param textContent - The inline script content (optional, for inline scripts)
 * @returns A script element with nonce applied
 *
 * @example
 * ```typescript
 * import { createScriptWithNonce } from '@/lib/csp';
 *
 * // External script
 * const script = createScriptWithNonce('https://example.com/script.js');
 * document.head.appendChild(script);
 *
 * // Inline script
 * const inlineScript = createScriptWithNonce(undefined, 'console.log("hello")');
 * document.head.appendChild(inlineScript);
 * ```
 */
export function createScriptWithNonce(
  src?: string,
  textContent?: string
): HTMLScriptElement {
  const script = document.createElement('script');

  const nonce = getNonce();
  if (nonce) {
    script.nonce = nonce;
  }

  if (src) {
    script.src = src;
  }

  if (textContent) {
    script.textContent = textContent;
  }

  return script;
}

/**
 * Creates a style element with the CSP nonce automatically applied.
 *
 * @param textContent - The CSS content for the style tag
 * @returns A style element with nonce applied
 *
 * @example
 * ```typescript
 * import { createStyleWithNonce } from '@/lib/csp';
 *
 * const style = createStyleWithNonce('.my-class { color: red; }');
 * document.head.appendChild(style);
 * ```
 */
export function createStyleWithNonce(textContent: string): HTMLStyleElement {
  const style = document.createElement('style');

  const nonce = getNonce();
  if (nonce) {
    style.nonce = nonce;
  }

  style.textContent = textContent;

  return style;
}
