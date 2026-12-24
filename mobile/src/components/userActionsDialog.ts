import {isBot} from '@utils/botUtils';

// The widest the actions dialog gets, and the screen width from which that
// applies: 400 plus the library's 26 px margin on each side.
const DIALOG_WIDTH = 400;
const WIDE_SCREEN = DIALOG_WIDTH + 2 * 26;

/**
 * Extra style for the "Actions for …" dialog at a given window width.
 *
 * It must always have a definite width. `alignSelf: 'center'` with only a
 * `maxWidth` made it size itself to its content: on a phone it came out narrow
 * and far too tall, and the Cancel row (which grows to fill) floated in the
 * empty space (Pixel 9a, 2026-12-25). On a phone the library default already
 * fills the width inside its margins; a wide screen gets a fixed, centred 400.
 */
export function actionsDialogStyle(
  windowWidth: number,
): {width: number; alignSelf: 'center'} | undefined {
  return windowWidth > WIDE_SCREEN
    ? {width: DIALOG_WIDTH, alignSelf: 'center'}
    : undefined;
}

export type UserAction = 'message' | 'challenge' | 'rate' | 'report' | 'ignore';

const EVERY_ACTION: UserAction[] = ['message', 'challenge', 'rate', 'report', 'ignore'];

/**
 * What the dialog offers for this account, in display order. TriviaBot and
 * SupportBot are not people: there is nobody to duel, rate, report or ignore,
 * so they get only a message.
 */
export function actionsFor(username: string): UserAction[] {
  return isBot(username) ? ['message'] : EVERY_ACTION;
}

/**
 * True when a message is the only thing on offer (the two bots). A dialog with
 * one choice is a wasted tap, so the caller opens the chat straight away.
 */
export function opensChatDirectly(username: string): boolean {
  const actions = actionsFor(username);
  return actions.length === 1 && actions[0] === 'message';
}

