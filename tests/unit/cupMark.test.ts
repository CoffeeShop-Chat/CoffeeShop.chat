// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CoffeeMark, CUP_PATH, HANDLE_PATH, STEAM_DISPLAY_PATHS, STEAM_GLYPH_PATHS,
} from '../../client/src/components/ui/CoffeeMark';
import { CUP, HANDLE, STEAM_DISPLAY, STEAM_GLYPH, withoutAlpha } from '../../scripts/renderBrandAssets.mjs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const root = resolve(__dirname, '../..');
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
// Path data reads the same with spaces or commas between numbers (SVG) and
// with or without them before a minus sign (Android), so compare without both.
const squash = (text: string) => text.replace(/[\s,]/g, '');

// Until 2026-12-25 the product showed five different cups: a line-art one on
// the website, an outlined one on the app icon, an icon-font one in the app, a
// sage-and-brown one in the browser tab and a tan one in web notifications.
// They are now one drawing — a cup that is also a speech bubble — and every
// copy of it must stay on the same paths.
describe('the CoffeeShop mark is one drawing', () => {
  it('is the same in the web component and in the script that writes the static files', () => {
    expect(CUP_PATH).toBe(CUP);
    expect(HANDLE_PATH).toBe(HANDLE);
    expect(STEAM_GLYPH_PATHS).toEqual(STEAM_GLYPH);
    expect(STEAM_DISPLAY_PATHS).toEqual(STEAM_DISPLAY);
  });

  const copies = [
    'client/public/favicon.svg',
    'client/public/assets/logo-cup-light.svg',
    'client/public/assets/logo-cup-dark.svg',
    'client/public/assets/icons/logo-cup.svg',
    'client/public/assets/og-card.svg',
    'mobile/assets/icon/app-icon.svg',
    'mobile/android/app/src/main/res/drawable/ic_stat_coffeeshop.xml',
    'mobile/android/app/src/main/res/drawable/ic_launcher_foreground.xml',
    'mobile/android/app/src/main/res/drawable/ic_launcher_monochrome.xml',
  ];

  it.each(copies)('%s carries the cup and its handle', (file) => {
    const text = squash(read(file));
    expect(text).toContain(squash(CUP));
    expect(text).toContain(squash(HANDLE));
  });

  it.each(copies)('%s carries one of the two cuts of steam, whole', (file) => {
    const text = squash(read(file));
    const glyph = STEAM_GLYPH.every((d: string) => text.includes(squash(d)));
    const display = STEAM_DISPLAY.every((d: string) => text.includes(squash(d)));
    expect(glyph || display).toBe(true);
  });

  it('leaves none of the old cups behind', () => {
    const old = [
      'M29 43 L33 70',      // website line-art cup
      'M19 31 L22 48',      // app icon's outlined cup
      'M 18 24 L 20 44',    // browser tab's gradient cup
      'cupGradient',
      '#8b9d83',            // sage, from before the redesign
    ];
    for (const file of [...copies, 'client/src/components/ui/CoffeeMark.tsx']) {
      const text = read(file);
      for (const fragment of old) expect(text, `${file} still has ${fragment}`).not.toContain(fragment);
    }
  });
});

describe('the files a browser or a phone is handed', () => {
  const png = (file: string) => {
    const bytes = readFileSync(resolve(root, file));
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colourType: bytes[25], size: bytes.length };
  };

  it('tab icon: the brand ink and paper, nothing else', () => {
    const colours = Array.from(read('client/public/favicon.svg').matchAll(/#[0-9a-fA-F]{6}/g)).map((m) => m[0].toUpperCase());
    expect(new Set(colours)).toEqual(new Set(['#221912', '#F2EBDD']));
  });

  it('browser-notification icon and share card have their real sizes', () => {
    // The notification icon (firebase-messaging-sw.js shows /favicon.png) used
    // to be a 1024 px, half-megabyte tan cup from the first version.
    const icon = png('client/public/favicon.png');
    expect([icon.width, icon.height]).toEqual([512, 512]);
    expect(icon.size).toBeLessThan(60_000);
    expect(read('client/public/firebase-messaging-sw.js')).toContain('/favicon.png');
    // The share card had been saved stretched, with no cup and a white band.
    const card = png('client/public/assets/og-card.png');
    expect([card.width, card.height]).toEqual([1200, 630]);
    expect(read('client/index.html')).toContain('https://coffeeshop.chat/assets/og-card.png');
  });

  it('iPhone app icon is a full square with no alpha channel (the App Store refuses one)', () => {
    const icon = png('mobile/ios/CoffeeShopMobile/Images.xcassets/AppIcon.appiconset/AppIcon.png');
    expect([icon.width, icon.height]).toEqual([1024, 1024]);
    expect(icon.colourType).toBe(2);
  });

  it('withoutAlpha turns an RGBA picture into the same picture in RGB', () => {
    const before = readFileSync(resolve(root, 'mobile/assets/icon/play-store-icon-512.png'));
    expect(before[25]).toBe(6);
    const after = withoutAlpha(before);
    expect(after[25]).toBe(2);
    expect([after.readUInt32BE(16), after.readUInt32BE(20)]).toEqual([512, 512]);
    expect(withoutAlpha(after)).toBe(after);
  });

  it('every file the script renders is in the repository', () => {
    for (const file of [
      'mobile/src/assets/brand/cup-glyph.png',
      'mobile/src/assets/brand/cup-glyph@2x.png',
      'mobile/src/assets/brand/cup-glyph@3x.png',
      'mobile/assets/icon/play-store-icon-512.png',
    ]) expect(existsSync(resolve(root, file)), file).toBe(true);
  });
});

describe('CoffeeMark', () => {
  const render = async (props: Parameters<typeof CoffeeMark>[0]) => {
    const container = document.createElement('div');
    const tree = createRoot(container);
    await act(async () => { tree.render(React.createElement(CoffeeMark, props)); });
    const svg = container.querySelector('svg')!;
    return { svg, done: () => act(async () => { tree.unmount(); }) };
  };

  it('display cut: three wisps in crema, an ink cup, and a name for screen readers', async () => {
    const { svg, done } = await render({ size: 76 });
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('width')).toBe('76');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Coffeeshop');
    const steam = svg.querySelector('g.cup-steam')!;
    expect(steam.querySelectorAll('path')).toHaveLength(3);
    expect(steam.getAttribute('class')).toContain('stroke-primary');
    expect(svg.querySelector(`path[d="${CUP_PATH}"]`)!.getAttribute('class')).toContain('fill-foreground');
    await done();
  });

  it('holds still unless asked to move', async () => {
    const still = await render({ size: 76 });
    expect(still.svg.getAttribute('class')).not.toContain('cs-cup-live');
    await still.done();
    const live = await render({ size: 76, animated: true });
    expect(live.svg.getAttribute('class')).toContain('cs-cup-live');
    await live.done();
  });

  it('glyph cut: two wisps, one colour taken from the text, and it never moves', async () => {
    const { svg, done } = await render({ size: 18, cut: 'glyph', animated: true, decorative: true });
    expect(svg.querySelector('g.cup-steam')).toBeNull();
    expect(svg.querySelectorAll('g path')).toHaveLength(2);
    expect(svg.querySelector('g')!.getAttribute('stroke')).toBe('currentColor');
    expect(svg.querySelector(`path[d="${CUP_PATH}"]`)!.getAttribute('fill')).toBe('currentColor');
    expect(svg.getAttribute('class')).not.toContain('cs-cup-live');
    // Beside the written name it is decoration, so the name is not read twice.
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBeNull();
    await done();
  });
});

describe('where the mark and the name appear on the website', () => {
  it('the steam animation is tied to the live class and stops for reduced motion', () => {
    const css = read('client/src/index.css');
    expect(css).toMatch(/\.cs-cup-live \.cup-steam path\s*\{\s*animation: cs-rise 3\.4s ease-in-out infinite;/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.cs-cup-live \.cup-steam path \{ animation: none; \}/);
    // The rise is measured in the drawing's 24 units; the 96-unit values would
    // throw the steam a third of the way up the picture.
    expect(css).toContain('translateY(-1.25px)');
    expect(css).not.toContain('translateY(-5px) scaleY(1.12)');
  });

  it('the landing page moves the steam and sets the name in the wordmark font', () => {
    const page = read('client/src/components/onboarding/LandingPage.tsx');
    expect(page).toContain('<CoffeeMark size={76} animated />');
    expect(page).toMatch(/<h1 className="[^"]*font-wordmark[^"]*"/);
  });

  it('the header inside the web app shows the glyph and the name, not an emoji', () => {
    const header = read('client/src/components/main/AppHeader.tsx');
    expect(header).not.toContain('☕');
    expect(header).toContain('<CoffeeMark cut="glyph" size={18} decorative />');
    expect(header).toContain('font-wordmark');
  });

  it('Young Serif is loaded and is the wordmark font only', () => {
    expect(read('client/src/fonts.css')).toContain('font-family: "Young Serif"');
    const tailwind = read('tailwind.config.ts');
    expect(tailwind).toMatch(/wordmark: \['"Young Serif"', "Georgia", "serif"\]/);
    expect(tailwind).toMatch(/display: \['"Bricolage Grotesque"'/);
  });
});
