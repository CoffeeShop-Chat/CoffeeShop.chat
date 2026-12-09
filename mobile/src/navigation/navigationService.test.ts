// navigationService creates its ref when it is imported, so the fake ref has to
// be made inside the factory (a `const` up here would not exist yet).
jest.mock('@react-navigation/native', () => {
  const ref = {isReady: jest.fn(), navigate: jest.fn(), reset: jest.fn()};
  return {createNavigationContainerRef: () => ref};
});

import {navigationRef, navigateWhenReady, flushPendingNavigation} from './navigationService';

const ref = navigationRef as unknown as {isReady: jest.Mock; navigate: jest.Mock};

beforeEach(() => {
  // Empty anything left waiting by the previous test, then start clean.
  ref.isReady.mockReset().mockReturnValue(true);
  flushPendingNavigation();
  ref.navigate.mockReset();
});

describe('navigateWhenReady', () => {
  it('navigates at once when the navigator is ready', () => {
    navigateWhenReady('ChooseServer', {address: 'chat.example.org'});
    expect(ref.navigate).toHaveBeenCalledWith('ChooseServer', {address: 'chat.example.org'});
  });

  it('keeps a request made too early and carries it out when the navigator is ready', () => {
    ref.isReady.mockReturnValue(false);
    navigateWhenReady('ChooseServer', {address: 'chat.example.org'});
    flushPendingNavigation(); // still not ready
    expect(ref.navigate).not.toHaveBeenCalled();

    ref.isReady.mockReturnValue(true);
    flushPendingNavigation();
    expect(ref.navigate).toHaveBeenCalledTimes(1);
    expect(ref.navigate).toHaveBeenCalledWith('ChooseServer', {address: 'chat.example.org'});

    flushPendingNavigation(); // nothing left
    expect(ref.navigate).toHaveBeenCalledTimes(1);
  });

  it('only the most recent early request is kept', () => {
    ref.isReady.mockReturnValue(false);
    navigateWhenReady('ChooseServer', {address: 'first.example.org'});
    navigateWhenReady('ChooseServer', {address: 'second.example.org'});
    ref.isReady.mockReturnValue(true);
    flushPendingNavigation();
    expect(ref.navigate.mock.calls).toEqual([['ChooseServer', {address: 'second.example.org'}]]);
  });
});
