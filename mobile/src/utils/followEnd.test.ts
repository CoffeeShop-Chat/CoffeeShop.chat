import {followEnd} from './followEnd';

describe('followEnd', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('goes to the end at once, and once more without animation when the burst is over', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350);

    follower.go(true);
    expect(toEnd.mock.calls).toEqual([[true]]);

    jest.advanceTimersByTime(349);
    expect(toEnd).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(toEnd.mock.calls).toEqual([[true], [false]]);

    // Nothing further until it is asked again.
    jest.advanceTimersByTime(5000);
    expect(toEnd).toHaveBeenCalledTimes(2);
  });

  it('settles once for a burst of calls, counted from the last of them', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350);

    // One answer in a bot chat: the list grows three times within half a second.
    follower.go(true);
    jest.advanceTimersByTime(200);
    follower.go(false);
    jest.advanceTimersByTime(200);
    follower.go(true);
    expect(toEnd.mock.calls).toEqual([[true], [false], [true]]);

    jest.advanceTimersByTime(349);
    expect(toEnd).toHaveBeenCalledTimes(3);
    jest.advanceTimersByTime(1);
    expect(toEnd.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it('cancel drops the settling pass but leaves the follower usable', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350);

    follower.go(true);
    follower.cancel();
    jest.advanceTimersByTime(1000);
    expect(toEnd).toHaveBeenCalledTimes(1);

    follower.go(false);
    jest.advanceTimersByTime(350);
    expect(toEnd.mock.calls).toEqual([[true], [false], [false]]);
  });

  it('does nothing after stop, so a late timer cannot move a screen that is gone', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350);

    follower.go(true);
    follower.stop();
    follower.go(true);
    jest.advanceTimersByTime(1000);
    expect(toEnd).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});

// The list reports a new size whenever rows are measured, mounted or dropped,
// not only when a message arrives. Answering every such report with a jump to
// the end made the list move by itself for as long as a long chat stayed open
// (Pixel, 2027-01-01: the height flipped between 83362 and 83310 five times a
// second, because one row at the edge of the mounted rows came and went with
// each jump).
describe('followEnd and the list reporting a new size', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('does not move for a size change that has no reason behind it', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350);

    follower.sized(1000);
    jest.advanceTimersByTime(2000);
    follower.sized(1200);
    jest.advanceTimersByTime(2000);

    expect(toEnd).not.toHaveBeenCalled();
  });

  it('follows the size for a short while after a reason, then no longer', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350, {followMs: 1000});

    follower.go(true); // a row was added
    jest.advanceTimersByTime(200);
    follower.sized(1200); // the new row is measured
    expect(toEnd.mock.calls).toEqual([[true], [false]]);

    jest.advanceTimersByTime(350); // the settling pass
    expect(toEnd).toHaveBeenCalledTimes(3);

    // A second later a row far above is dropped and the height changes: not a reason.
    jest.advanceTimersByTime(1000);
    follower.sized(1148);
    jest.advanceTimersByTime(1000);
    expect(toEnd).toHaveBeenCalledTimes(3);
  });

  it('keeps following while the list keeps growing, as when a long chat opens', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350, {followMs: 1000});

    follower.go(false); // the chat is laid out
    let height = 800;
    for (let i = 0; i < 50; i++) {
      jest.advanceTimersByTime(100); // five seconds in all, far beyond followMs
      height += 1650;
      follower.sized(height);
    }
    expect(toEnd).toHaveBeenCalledTimes(51);

    jest.advanceTimersByTime(350);
    expect(toEnd).toHaveBeenCalledTimes(52); // settled once at the real end
    jest.advanceTimersByTime(5000);
    expect(toEnd).toHaveBeenCalledTimes(52);
  });

  it('stops when the height only flips between two values', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350, {followMs: 1000});

    follower.go(false);
    jest.advanceTimersByTime(100);
    follower.sized(83362);
    // Twenty seconds of what the phone did.
    for (let i = 0; i < 250; i++) {
      jest.advanceTimersByTime(80);
      follower.sized(i % 2 === 0 ? 83310 : 83362);
    }

    // Followed for about a second after the reason, not for twenty.
    expect(toEnd.mock.calls.length).toBeLessThan(20);
    const calls = toEnd.mock.calls.length;
    jest.advanceTimersByTime(5000);
    follower.sized(83310);
    follower.sized(83362);
    jest.advanceTimersByTime(5000);
    expect(toEnd).toHaveBeenCalledTimes(calls);
  });

  it('gives up after the cap even if the list never stops growing', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350, {followMs: 1000, capMs: 3000});

    follower.go(false);
    let height = 800;
    for (let i = 0; i < 100; i++) {
      jest.advanceTimersByTime(100); // ten seconds
      height += 100;
      follower.sized(height);
    }
    // The reason itself, the thirty reports inside the three seconds, and one
    // settling pass after the last of them. The seventy later reports are ignored.
    expect(toEnd).toHaveBeenCalledTimes(32);
  });

  it('ends at once when the person starts to scroll', () => {
    const toEnd = jest.fn();
    const follower = followEnd(toEnd, 350, {followMs: 1000});

    follower.go(true);
    follower.cancel(); // onScrollBeginDrag
    follower.sized(5000);
    jest.advanceTimersByTime(2000);

    expect(toEnd.mock.calls).toEqual([[true]]);
  });
});
