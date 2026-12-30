/**
 * Runs `run` once, `delayMs` after the first call of a burst; calls made while
 * it waits add nothing. The wait is not restarted by later calls, so a steady
 * stream of them cannot postpone it for ever. (The app has the same helper.)
 */
export function coalesce(run: () => void, delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const fire = () => {
    timer = null;
    run();
  };
  return {
    schedule() {
      if (timer === null) timer = setTimeout(fire, delayMs);
    },
    /** Run now if a run is waiting. */
    flush() {
      if (timer === null) return;
      clearTimeout(timer);
      fire();
    },
  };
}
