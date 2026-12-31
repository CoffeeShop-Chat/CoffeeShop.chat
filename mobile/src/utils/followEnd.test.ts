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
