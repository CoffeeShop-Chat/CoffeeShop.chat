/**
 * Meta (Facebook) Pixel, used only to measure which ad leads to invite requests.
 *
 * Privacy limits, on purpose:
 * - Off unless VITE_META_PIXEL_ID is set at build time.
 * - Loaded only for visits that arrived from a Meta ad (fbclid or a Meta
 *   utm_source), and only on the logged-out landing page. Organic visitors and
 *   signed-in users never load Meta's script.
 * - Sends two events only: PageView and Lead (an invite request). No advanced
 *   matching (no email or phone is ever passed), and Meta's automatic event
 *   collection (button clicks, page metadata) is switched off.
 */
import { getAdAttribution } from './adAttribution';

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  push: Fbq;
  loaded: boolean;
  version: string;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

let initialised = false;

/** Pixel ids are long digit strings; anything else is treated as unset. */
export function readMetaPixelId(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return /^\d{8,20}$/.test(value) ? value : null;
}

function pixelId(): string | null {
  return readMetaPixelId(import.meta.env.VITE_META_PIXEL_ID);
}

/** Load the Pixel for this visit if it is configured and the visit came from a Meta ad. Safe to call repeatedly. */
export function initMetaPixelForAdVisit(): void {
  if (initialised || typeof window === 'undefined') return;
  const id = pixelId();
  if (!id || !getAdAttribution().from_meta) return;
  initialised = true;

  // Meta's standard loader stub, without the inline <script>: queue calls
  // until fbevents.js arrives, then it replays them.
  if (!window.fbq) {
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue.push(args);
    } as Fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    window.fbq = fbq;
    window._fbq = fbq;

    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
  }

  window.fbq('set', 'autoConfig', false, id);
  window.fbq('init', id);
  window.fbq('track', 'PageView');
}

/** Report a successful invite request as a Lead. Does nothing unless the Pixel was loaded for this visit. */
export function trackMetaLead(): void {
  if (!initialised || !window.fbq) return;
  window.fbq('track', 'Lead', { content_name: 'invite_request' });
}
