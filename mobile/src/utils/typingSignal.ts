// "… is typing". The sender's app says so over the live connection
// ({ type: 'typing', receiverId, active }) and the server passes it on, only
// within an existing conversation. No native imports: usable under Jest.

/** While typing continues, say so again this often. */
export const TYPING_RESEND_MS = 5000;
/**
 * The indicator leaves by itself this long after the last signal, so a lost
 * "stopped" (the other app closed, the connection dropped) cannot leave it up.
 * Longer than the resend interval, so it does not flicker between signals.
 */
export const TYPING_VISIBLE_MS = 8000;

/**
 * Turns "a key was pressed" / "the box is empty" into as few signals as will
 * do: one when typing starts, one every `TYPING_RESEND_MS` while it goes on,
 * one when it stops.
 */
export function createTypingSender(
  send: (active: boolean) => void,
  now: () => number = Date.now,
) {
  let lastSaidTypingAt: number | null = null;
  return {
    typing(active: boolean): void {
      if (!active) {
        if (lastSaidTypingAt !== null) {
          lastSaidTypingAt = null;
          send(false);
        }
        return;
      }
      const at = now();
      if (lastSaidTypingAt === null || at - lastSaidTypingAt >= TYPING_RESEND_MS) {
        lastSaidTypingAt = at;
        send(true);
      }
    },
  };
}

/** Shows the indicator on a signal and hides it when told, or by itself. */
export class TypingWatch {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly show: (visible: boolean) => void) {}

  signal(active: boolean): void {
    this.clear();
    this.show(active);
    if (active) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.show(false);
      }, TYPING_VISIBLE_MS);
    }
  }

  /** Stop the pending hide without changing what is shown. */
  clear(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
