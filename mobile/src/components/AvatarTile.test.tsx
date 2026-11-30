// AvatarTile → resolveAvatarUrl → apiClient, whose real module pulls in
// @react-native-cookies/cookies + react-native-keychain (untransformed native
// modules Jest can't parse). Mock the API_BASE_URL boundary the same way
// avatarUrl.test.ts does, so this suite doesn't have to load that chain.
jest.mock('@services/apiClient', () => ({
  API_BASE_URL: 'http://localhost:5001',
}));

import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {Image} from 'react-native';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import AvatarTile from './AvatarTile';

const render = async (el: React.ReactElement) => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<PaperProvider theme={cafeLightTheme}>{el}</PaperProvider>);
  });
  return tree!;
};

describe('AvatarTile', () => {
  it('renders an Image with the resolved PNG url for a proxy-path avatarUrl', async () => {
    const tree = await render(
      <AvatarTile name="VelvetFox" avatarUrl="/api/avatars/u1/bottts/s1" size={56} radius={16} />,
    );
    const img = tree.root.findByType(Image);
    expect(img.props.source.uri).toMatch(/\/api\/avatars\/u1\/bottts\/s1\?format=png$/);
  });

  it('falls back to the stamp initial when avatarUrl is missing', async () => {
    const tree = await render(<AvatarTile name="VelvetFox" avatarUrl={null} size={56} radius={16} />);
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain('"V"');
  });

  it('falls back to the stamp initial when the image errors', async () => {
    const tree = await render(
      <AvatarTile name="MossyOwl" avatarUrl="/api/avatars/u2/bottts/s2" size={56} radius={16} />,
    );
    await act(async () => {
      tree.root.findByType(Image).props.onError();
    });
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain('"M"');
  });

  it('retries the avatar when avatarUrl changes after an image error', async () => {
    const tree = await render(
      <AvatarTile name="MossyOwl" avatarUrl="/api/avatars/u2/bottts/s2" size={56} radius={16} />,
    );
    // Trigger error on the first uri
    await act(async () => {
      tree.root.findByType(Image).props.onError();
    });
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain('"M"');

    // Update with a different avatarUrl — should retry the new uri
    await act(async () => {
      tree.update(
        <PaperProvider theme={cafeLightTheme}>
          <AvatarTile name="MossyOwl" avatarUrl="/api/avatars/u2/bottts/OTHER" size={56} radius={16} />
        </PaperProvider>,
      );
    });

    // The new uri should render as an Image (fallback gone)
    expect(tree.root.findAllByType(Image)).toHaveLength(1);
    const img = tree.root.findByType(Image);
    expect(img.props.source.uri).toMatch(/\/api\/avatars\/u2\/bottts\/OTHER\?format=png$/);
  });
});
