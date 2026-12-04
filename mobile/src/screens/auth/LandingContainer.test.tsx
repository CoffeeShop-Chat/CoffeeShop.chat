import React from 'react';
import renderer, {act} from 'react-test-renderer';

const mockNavigation = {navigate: jest.fn()};
let mockParams: object | undefined;
let mockCaptured: {onStartBrewing: (d: any) => Promise<void>} | null = null;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: mockParams}),
}));
jest.mock('./LandingScreen', () => ({
  LandingScreen: (props: any) => {
    mockCaptured = props;
    return null;
  },
}));

import {LandingContainer} from './LandingContainer';

const userData = {username: 'pat', interests: ['Music'], ageAttested: true};

const submit = async (params: object | undefined) => {
  mockParams = params;
  mockNavigation.navigate.mockReset();
  await act(async () => {
    renderer.create(<LandingContainer />);
  });
  await act(async () => {
    await mockCaptured!.onStartBrewing(userData);
  });
  return mockNavigation.navigate.mock.calls[0];
};

describe('LandingContainer', () => {
  it('carries the proof position to Terms', async () => {
    const [route, args] = await submit({joinLatitude: 23.81, joinLongitude: 90.41});
    expect(route).toBe('Terms');
    expect(args.userData).toMatchObject({username: 'pat', joinLatitude: 23.81, joinLongitude: 90.41});
  });
  it('carries the invite code to Terms', async () => {
    const [, args] = await submit({inviteCode: 'ABCD-1234'});
    expect(args.userData).toMatchObject({username: 'pat', inviteCode: 'ABCD-1234'});
  });
  it('with no params carries no pass', async () => {
    const [, args] = await submit(undefined);
    expect(args.userData.inviteCode).toBeUndefined();
    expect(args.userData.joinLatitude).toBeUndefined();
  });
});
