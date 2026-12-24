// Choosing a server — the words on the screens and the "what works here" rules.
// Pure (no native or network imports), so screens can use it under Jest.
import type {ServerInfo} from '@shared/schema';
import {sourceLink, type AddressProblem} from './serverAddress';

// Wording follows the design canvas "Choose a server — mobile screens" (artboards 2–4).

/** Shown under the address field, and as the error when someone types http://. */
export const SECURE_ONLY_HINT = 'Only secure (https) addresses work.';
export const SHARE_LINK_HINT =
  'Got a share link from a community? Tap it and the address is filled in for you.';

export function addressProblemMessage(problem: AddressProblem): string {
  switch (problem) {
    case 'empty':
      return 'Enter the address of the server.';
    case 'insecure':
      return SECURE_ONLY_HINT;
    case 'invalid':
      return "That doesn't look like a server address. Enter it like chat.example.org.";
  }
}

export type CheckProblem = 'not_a_server' | 'unreachable';

export function checkProblemMessage(problem: CheckProblem): string {
  switch (problem) {
    case 'not_a_server':
      return 'No CoffeeShop server answered at this address. Check the spelling, or ask the people who run it.';
    case 'unreachable':
      return "Couldn't reach that address. Check your connection and try again.";
  }
}

export const TOO_NEW_MESSAGE = 'This server needs a newer version of the app. Update the app to join it.';
export const ALREADY_HERE_MESSAGE = 'You are already on this server.';
export const PUSH_UNAVAILABLE_MESSAGE = 'Push notifications are not available on this server';
export const TERMS_UNAVAILABLE_MESSAGE =
  "Couldn't load this server's Terms. You can't sign up here until they load.";

/** The fixed warning on the confirmation screen. `defaultHost` is the server this app ships with. */
export function otherServerWarning(defaultHost: string): string {
  return (
    'This server is run by someone else. It has its own rules, moderators and privacy policy. ' +
    `${defaultHost} cannot see or act on anything that happens there.`
  );
}

/**
 * Push reaches this device only through the Firebase project the app was built
 * with. On the default server that is taken as given (today's behaviour); on any
 * other server the server must say it sends through that same project.
 * Anything unknown means no.
 */
export function pushAllowed(isDefault: boolean, info: ServerInfo | null, appProjectId: string | null): boolean {
  if (isDefault) {
    return true;
  }
  return !!info && !!appProjectId && info.features.pushProjectId === appProjectId;
}

/** Attestation headers (Bean earning) are sent only where the server says it verifies them. */
export function attestationAllowed(isDefault: boolean, info: ServerInfo | null): boolean {
  return isDefault || info?.features.beanEarning === true;
}

/** One line of "On this server": shown as "Works: …" or "Not available: …". */
export type FeatureLine = {key: 'core' | 'push' | 'beans'; works: boolean; text: string};
export const FEATURE_WORKS = 'Works:';
export const FEATURE_UNAVAILABLE = 'Not available:';

/** What works on a server and what does not, in the order shown on the confirmation screen. */
export function serverFeatureLines(
  isDefault: boolean,
  info: ServerInfo | null,
  appProjectId: string | null,
): FeatureLine[] {
  const push = pushAllowed(isDefault, info, appProjectId);
  return [
    {key: 'core', works: true, text: 'chat, feed, duels and friends'},
    {
      key: 'push',
      works: push,
      text: push
        ? 'push notifications'
        : 'push notifications. You see new messages when you open the app.',
    },
    {key: 'beans', works: attestationAllowed(isDefault, info), text: 'earning Beans'},
  ];
}

/** The welcome screen's one line. A statement, not a link: nothing there should pull a newcomer out of sign-up. */
export const OPEN_SOURCE_LINE = 'open source · AGPL-3.0';

/**
 * The "Source code" row in Settings. The code is AGPL, so people using a
 * server are to be offered its source; the row shows where this server says
 * its own is. Null while nothing is known about the server (the row is left
 * out). A server that gives no link keeps the row, with no address to open:
 * that is exactly the case a visitor should be able to see.
 */
export function sourceCodeRow(
  info: Pick<ServerInfo, 'links'> | null,
): {subtitle: string; url: string | null} | null {
  if (!info) return null;
  const link = sourceLink(info);
  return link
    ? {subtitle: `AGPL-3.0 · ${link.host}`, url: link.url}
    : {subtitle: 'Not provided by this server', url: null};
}

