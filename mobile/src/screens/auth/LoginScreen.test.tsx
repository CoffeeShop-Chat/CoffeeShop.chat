import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, TextInput, Button} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {ApiError} from '../../utils/apiError';

const mockPost = jest.fn();
const mockSetUser = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockParams: {token?: string} | undefined;
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {post: (...args: unknown[]) => mockPost(...args)},
}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({setUser: mockSetUser})}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: mockParams}),
}));

import {LoginScreen} from './LoginScreen';
import {ResetPasswordScreen} from './ResetPasswordScreen';

let tree: renderer.ReactTestRenderer;
const mount = (screen: React.ReactElement) =>
  act(async () => {
    tree = renderer.create(<PaperProvider theme={cafeLightTheme}>{screen}</PaperProvider>);
  });
const type = (label: string, value: string) =>
  act(async () => {
    tree.root.findAllByType(TextInput).find(i => i.props.label === label)!.props.onChangeText(value);
  });
const press = (label: string) =>
  act(async () => {
    await tree.root.findAllByType(Button).find(b => b.props.children === label)!.props.onPress();
  });

beforeEach(() => jest.clearAllMocks());
// Paper's TextInput keeps a timer running; left mounted it breaks another suite.
afterEach(() => act(async () => tree.unmount()));

it('signs in through the route the server has', async () => {
  const user = {id: 'u1'};
  mockPost.mockResolvedValue({user});
  await mount(<LoginScreen />);
  await type('Email', 'a@example.org');
  await type('Password', 'secret');
  await press('Log In');
  expect(mockPost).toHaveBeenCalledWith('/api/auth/login', {email: 'a@example.org', password: 'secret'});
  expect(mockSetUser).toHaveBeenCalledWith(user);
});

it("shows the server's reason, without the status number", async () => {
  mockPost.mockRejectedValue(new ApiError(400, 'Invalid email or password.'));
  await mount(<LoginScreen />);
  await type('Email', 'a@example.org');
  await type('Password', 'wrong');
  await press('Log In');
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Invalid email or password.');
  expect(text).not.toContain('400:');
});

it('sends "Create New Account" to the normal sign-up', async () => {
  await mount(<LoginScreen />);
  await press('Create New Account');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('Invite');
});

it('resets a password with the field name the server reads', async () => {
  mockParams = {token: 'tok123'};
  mockPost.mockResolvedValue({message: 'ok'});
  await mount(<ResetPasswordScreen />);
  await type('New Password', 'Str0ng!Passw0rd9');
  await type('Confirm Password', 'Str0ng!Passw0rd9');
  await press('Reset Password');
  expect(mockPost).toHaveBeenCalledWith('/api/auth/password-reset/tok123', {newPassword: 'Str0ng!Passw0rd9'});
  expect(mockNavigation.navigate).toHaveBeenCalledWith('Login');
});
