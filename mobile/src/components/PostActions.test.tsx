import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import {PostActions} from './PostActions';

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const icons = (canDelete: boolean) => {
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <PostActions
          likeCount={0}
          commentCount={0}
          isLiked={false}
          onLike={() => {}}
          onComment={() => {}}
          onReport={() => {}}
          onDelete={() => {}}
          canDelete={canDelete}
        />
      </PaperProvider>,
    );
  });
  return Array.from(
    new Set(
      tree!.root
        .findAll(node => typeof node.props.icon === 'string')
        .map(node => node.props.icon as string),
    ),
  );
};

// Nobody reports their own post: the server refuses it ("You cannot report
// your own post") and the website never offered it. The app showed the flag on
// every post (reported 2026-12-25).
describe('PostActions', () => {
  it('offers the flag on someone else’s post, and no delete', () => {
    const shown = icons(false);
    expect(shown).toContain('flag-outline');
    expect(shown).not.toContain('delete-outline');
  });

  it('offers delete on your own post, and no flag', () => {
    const shown = icons(true);
    expect(shown).toContain('delete-outline');
    expect(shown).not.toContain('flag-outline');
  });
});
