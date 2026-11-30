import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {Eyebrow} from './Eyebrow';
import {WarnCallout} from './WarnCallout';

const wrap = (el: React.ReactElement) =>
  renderer.create(<PaperProvider theme={cafeLightTheme}>{el}</PaperProvider>);

describe('Eyebrow', () => {
  it('uppercases its text and uses the cremaText role', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = wrap(<Eyebrow>invite only</Eyebrow>);
    });
    const texts = tree.root.findAll(n => n.props.testID === 'eyebrow-text');
    expect(texts.length).toBeGreaterThan(0);
    const eyebrow = texts.find((t: any) => t.props.children === 'INVITE ONLY');
    expect(eyebrow).toBeTruthy();
    expect(eyebrow!.props.children).toBe('INVITE ONLY');
    const flat = [eyebrow!.props.style].flat(Infinity).filter(Boolean);
    expect(flat.some((s: any) => s.color === '#9A4526')).toBe(true);
  });
});

describe('WarnCallout', () => {
  it('renders children inside a warn-toned box', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = wrap(<WarnCallout testID="cb">Too many requests</WarnCallout>);
    });
    const box = tree.root.findAll(n => n.props.testID === 'cb' && n.props.style);
    expect(box.length).toBeGreaterThan(0);
    const warnBox = box[0];
    const flat = [warnBox.props.style].flat(Infinity).filter(Boolean);
    expect(flat.some((s: any) => s.borderColor === '#C68A2E')).toBe(true);
  });
});
