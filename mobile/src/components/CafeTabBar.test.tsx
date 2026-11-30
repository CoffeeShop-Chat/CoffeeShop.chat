import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, Text} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import CafeTabBar from './CafeTabBar';

// @react-navigation/native ships untransformed ESM that Jest can't parse (it is
// outside the transformIgnorePatterns allowlist), so mock it the same way the
// screen tests do. CafeTabBar only uses CommonActions.navigate — mirror its real
// shape (the route object becomes the payload of a NAVIGATE action) so the
// dispatch-form assertions below are faithful.
jest.mock('@react-navigation/native', () => ({
  CommonActions: {
    navigate: (route: any) => ({type: 'NAVIGATE', payload: route}),
  },
}));

// Minimal React Navigation BottomTabBarProps stand-in: 3 routes, index 1 active,
// one route carrying a tabBarBadge (the dot contract).
const routes = [
  {key: 'discover-1', name: 'Discover'},
  {key: 'chats-1', name: 'Chats'},
  {key: 'duels-1', name: 'Duels'},
];
const makeProps = (overrides: Record<string, any> = {}) => ({
  state: {index: 1, key: 'tabs-root', routes},
  insets: {bottom: 0, top: 0, left: 0, right: 0},
  // `emit` returns the tabPress event whose `defaultPrevented` the bar reads; a
  // test can force it true for a single press via
  // `.mockReturnValueOnce({defaultPrevented: true})` to exercise the guard.
  // `dispatch` is the stock navigate mechanism (CommonActions.navigate form).
  navigation: {
    emit: jest.fn(() => ({defaultPrevented: false})),
    navigate: jest.fn(),
    dispatch: jest.fn(),
  },
  descriptors: Object.fromEntries(
    routes.map(r => [
      r.key,
      {
        options: {
          tabBarLabel: r.name,
          tabBarIcon: () => null,
          ...(r.name === 'Duels' ? {tabBarBadge: 2} : {}),
        },
      },
    ]),
  ),
  ...overrides,
});

const render = async (props: any) => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <CafeTabBar {...props} />
      </PaperProvider>,
    );
  });
  return tree;
};

describe('CafeTabBar', () => {
  it('renders one tab per route with accessibility role/state', async () => {
    const tree = await render(makeProps());
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    expect(tabs).toHaveLength(3);
    expect(tabs[1].props.accessibilityState).toMatchObject({selected: true});
    expect(tabs[0].props.accessibilityState).toMatchObject({selected: false});
  });

  it('navigates on press of an inactive tab', async () => {
    const props = makeProps();
    const tree = await render(props);
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    await act(async () => tabs[2].props.onPress());
    // Stock BottomTabBar navigate form: a NAVIGATE action for the pressed route,
    // scoped to this navigator (target === state.key). navigation.navigate is
    // not used.
    expect(props.navigation.dispatch).toHaveBeenCalledTimes(1);
    const action = props.navigation.dispatch.mock.calls[0][0];
    expect(action.type).toBe('NAVIGATE');
    expect(action.payload).toMatchObject({name: 'Duels'});
    expect(action.target).toBe('tabs-root');
    expect(props.navigation.navigate).not.toHaveBeenCalled();
  });

  it('does not navigate when the active tab is pressed', async () => {
    const props = makeProps();
    const tree = await render(props);
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    // Tab index 1 (Chats) is the active tab (state.index === 1).
    await act(async () => tabs[1].props.onPress());
    expect(props.navigation.dispatch).not.toHaveBeenCalled();
  });

  it('does not navigate when a tabPress listener calls preventDefault', async () => {
    const props = makeProps();
    // Emulate a listener that prevented the default tabPress behaviour.
    props.navigation.emit.mockReturnValueOnce({defaultPrevented: true});
    const tree = await render(props);
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    await act(async () => tabs[2].props.onPress());
    expect(props.navigation.dispatch).not.toHaveBeenCalled();
  });

  it('does not render a badge dot when tabBarBadge is 0', async () => {
    const props = makeProps();
    // Numeric zero must not show the dot (string badges / positive numbers do).
    props.descriptors['duels-1'].options.tabBarBadge = 0;
    const tree = await render(props);
    const dots = tree.root.findAll(
      n => n.props.testID === 'cafe-tab-badge' && typeof n.type === 'string',
    );
    expect(dots).toHaveLength(0);
  });

  it('emits tabLongPress on long press of a tab', async () => {
    const props = makeProps();
    const tree = await render(props);
    const tabs = tree.root.findAll(
      n => n.props.accessibilityRole === 'tab' && typeof n.props.onPress === 'function',
    );
    await act(async () => tabs[2].props.onLongPress());
    expect(props.navigation.emit).toHaveBeenCalledWith({
      type: 'tabLongPress',
      target: 'duels-1',
    });
  });

  it('renders a badge dot only for routes with tabBarBadge set', async () => {
    const tree = await render(makeProps());
    // Filter to the host node: react-test-renderer's findAll defaults to
    // {deep:true} and RN's `View` is a forwardRef composite wrapping a host
    // node, so a single <View testID> matches twice (composite + host). Match
    // the host only, so this asserts "exactly one dot on screen" — same quirk
    // and fix as LocationSelector.test.tsx.
    const dots = tree.root.findAll(
      n => n.props.testID === 'cafe-tab-badge' && typeof n.type === 'string',
    );
    expect(dots).toHaveLength(1);
  });

  it('uppercases labels', async () => {
    const tree = await render(makeProps());
    const labels = tree.root
      .findAllByType(Text)
      .map(n => n.props.children)
      .filter(c => typeof c === 'string');
    expect(labels).toContain('DISCOVER');
  });

  it('renders the active indicator at the sheet inset (30% per side)', async () => {
    const tree = await render(makeProps());
    const flat = JSON.stringify(tree.toJSON());
    expect(flat).toContain('"left":"30%"');
    expect(flat).toContain('"right":"30%"');
  });
});
