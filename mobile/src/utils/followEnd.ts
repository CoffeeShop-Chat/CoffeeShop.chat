/**
 * Keeps a list at its newest row, for a reason and never by itself.
 *
 * `go(animated)` is a reason to be at the end: a row was added, the chat was
 * laid out, the keyboard changed the list's frame. It asks `toEnd` at once,
 * and once more without animation `settleMs` after the last call of a burst.
 * The second pass is what makes the list end up at its end: one new message
 * asks several times within half a second (some animated), a later request
 * does not reliably win over one still in flight, and the list reports its new
 * size before the new rows are on screen, so a request made at that moment can
 * stop at the old end.
 *
 * `sized(height)` is the list reporting a new height. That is NOT a reason: a
 * long list reports one whenever rows far from the screen are measured, mounted
 * or dropped. It is followed only for `followMs` after a reason, and for longer
 * only while the list keeps growing taller than it has been since that reason
 * (a long chat being laid out), never beyond `capMs`.
 *
 * Why: answering every report with a jump made a 500-row chat move by itself
 * for as long as it stayed open (Pixel, 2027-01-01). The jump dropped one row
 * at the edge of the mounted rows, the height changed by the gap between that
 * row's real and estimated height, the change caused the next jump, which
 * brought the row back: two heights in turn, five times a second.
 */
export type FollowEndOptions = {
  /** How long a reason stays fresh for size reports. */
  followMs?: number;
  /** The longest a single reason is followed, however long the list keeps growing. */
  capMs?: number;
};

export function followEnd(
  toEnd: (animated: boolean) => void,
  settleMs: number,
  {followMs = 1000, capMs = 15000}: FollowEndOptions = {},
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let reasonAt = 0; // when the last reason came
  let freshUntil = 0; // size reports are followed until then
  let tallest = 0; // the tallest the list has been since that reason
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const jump = (animated: boolean) => {
    toEnd(animated);
    clear();
    timer = setTimeout(() => {
      timer = null;
      toEnd(false);
    }, settleMs);
  };
  return {
    go(animated: boolean) {
      if (stopped) return;
      reasonAt = Date.now();
      freshUntil = reasonAt + followMs;
      tallest = 0;
      jump(animated);
    },
    /** The list reports its height. Followed only while a reason is fresh. */
    sized(height: number) {
      if (stopped) return;
      const now = Date.now();
      if (now > freshUntil) return;
      if (height > tallest) {
        tallest = height;
        freshUntil = Math.min(now + followMs, reasonAt + capMs);
      }
      jump(false);
    },
    /** Drop the settling pass and stop following, for when the person goes, or is taken, somewhere else in the list. */
    cancel() {
      clear();
      freshUntil = 0;
    },
    /** For good, when the screen goes away: timers still due do nothing. */
    stop() {
      stopped = true;
      freshUntil = 0;
      clear();
    },
  };
}
