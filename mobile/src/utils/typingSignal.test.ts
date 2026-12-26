import {
  TYPING_RESEND_MS,
  TYPING_VISIBLE_MS,
  TypingWatch,
  createTypingSender,
} from './typingSignal';

describe('createTypingSender', () => {
  const setup = () => {
    let now = 1_000_000;
    const sent: boolean[] = [];
    const sender = createTypingSender(active => sent.push(active), () => now);
    return {sent, sender, advance: (ms: number) => (now += ms)};
  };

  it('says "typing" on the first keystroke and not again for every one after it', () => {
    const {sent, sender, advance} = setup();
    sender.typing(true);
    advance(300);
    sender.typing(true);
    advance(300);
    sender.typing(true);
    expect(sent).toEqual([true]);
  });

  it('says it again once the other side would otherwise stop showing it', () => {
    const {sent, sender, advance} = setup();
    sender.typing(true);
    advance(TYPING_RESEND_MS);
    sender.typing(true);
    expect(sent).toEqual([true, true]);
  });

  it('says "stopped" once, and only if it had said "typing"', () => {
    const {sent, sender} = setup();
    sender.typing(false);
    expect(sent).toEqual([]);

    sender.typing(true);
    sender.typing(false);
    sender.typing(false);
    expect(sent).toEqual([true, false]);
  });

  it('starts afresh after stopping, without waiting out the interval', () => {
    const {sent, sender, advance} = setup();
    sender.typing(true);
    sender.typing(false);
    advance(200);
    sender.typing(true);
    expect(sent).toEqual([true, false, true]);
  });

  it('resends well before the indicator would time out on the other side', () => {
    expect(TYPING_RESEND_MS).toBeLessThan(TYPING_VISIBLE_MS);
  });
});

describe('TypingWatch', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows on a signal and hides when told the person stopped', () => {
    const seen: boolean[] = [];
    const watch = new TypingWatch(visible => seen.push(visible));
    watch.signal(true);
    watch.signal(false);
    expect(seen).toEqual([true, false]);
  });

  it('hides by itself when no further signal comes', () => {
    const seen: boolean[] = [];
    const watch = new TypingWatch(visible => seen.push(visible));
    watch.signal(true);
    jest.advanceTimersByTime(TYPING_VISIBLE_MS - 1);
    expect(seen).toEqual([true]);
    jest.advanceTimersByTime(1);
    expect(seen).toEqual([true, false]);
  });

  it('stays up while signals keep coming', () => {
    const seen: boolean[] = [];
    const watch = new TypingWatch(visible => seen.push(visible));
    watch.signal(true);
    jest.advanceTimersByTime(TYPING_RESEND_MS);
    watch.signal(true);
    jest.advanceTimersByTime(TYPING_RESEND_MS);
    watch.signal(true);
    jest.advanceTimersByTime(TYPING_RESEND_MS);
    expect(seen.filter(v => v === false)).toEqual([]);
  });

  it('does nothing after it is cleared', () => {
    const seen: boolean[] = [];
    const watch = new TypingWatch(visible => seen.push(visible));
    watch.signal(true);
    watch.clear();
    jest.advanceTimersByTime(TYPING_VISIBLE_MS * 2);
    expect(seen).toEqual([true]);
  });
});
