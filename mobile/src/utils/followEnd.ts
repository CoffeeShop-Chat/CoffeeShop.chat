/**
 * Keeps a list at its newest row.
 *
 * `go(animated)` asks `toEnd` at once, and once more without animation
 * `settleMs` after the last call of a burst. The second pass is what makes the
 * list end up at its end: one new message asks several times within half a
 * second (some animated), a later request does not reliably win over one still
 * in flight, and the list reports its new size before the new rows are on
 * screen, so a request made at that moment can stop at the old end.
 */
export function followEnd(toEnd: (animated: boolean) => void, settleMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    go(animated: boolean) {
      if (stopped) return;
      toEnd(animated);
      clear();
      timer = setTimeout(() => {
        timer = null;
        toEnd(false);
      }, settleMs);
    },
    /** Drop the settling pass, for when the person goes, or is taken, somewhere else in the list. */
    cancel() {
      clear();
    },
    /** For good, when the screen goes away: timers still due do nothing. */
    stop() {
      stopped = true;
      clear();
    },
  };
}
