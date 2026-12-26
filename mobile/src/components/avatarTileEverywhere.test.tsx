import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

import {PostCard} from './PostCard';

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(path.dirname(expect.getState().testPath as string), '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry: any) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });
}

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

// Every author on the Feed showed as a plain orange square (seen on a Pixel,
// 2026-12-25): the card used the stock avatar with the raw `avatarUrl`, which
// is empty for most people and a server-relative path for the rest, and the
// stock avatar's fallback is a blank block in the primary colour. `AvatarTile`
// resolves the address and falls back to a tinted tile with the initial.
describe('avatars', () => {
  it('shows the author’s initial on a feed post when there is no picture', () => {
    const post = {
      id: 'p1',
      content: 'hello',
      createdAt: new Date().toISOString(),
      likeCount: 0,
      commentCount: 0,
      isLiked: false,
      author: {id: 'u2', username: 'GentleDeer35', avatarUrl: null},
    } as any;
    act(() => {
      tree = renderer.create(
        <PaperProvider theme={cafeLightTheme}>
          <PostCard post={post} onAuthorPress={() => {}} />
        </PaperProvider>,
      );
    });
    const texts = tree!.root
      .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
      .map(node => node.props.children as string);
    expect(texts).toContain('G');
  });

  it('are never drawn with the stock avatar outside the picker', () => {
    const offenders = sourceFiles(SRC)
      .filter(file => !file.endsWith(path.join('components', 'AvatarSelector.tsx')))
      .filter(file => /Avatar\.(Image|Icon|Text)\b/.test(fs.readFileSync(file, 'utf8')))
      .map(file => path.relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
