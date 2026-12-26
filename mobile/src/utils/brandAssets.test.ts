// A module, so these names do not collide with other test files' top-level ones.
export {};

const fs = require('fs');
const path = require('path');

const MOBILE = path.resolve(path.dirname(expect.getState().testPath as string), '../..');
const RES = path.join(MOBILE, 'android/app/src/main/res');
const IOS = path.join(MOBILE, 'ios/CoffeeShopMobile');
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const squash = (text: string) => text.replace(/[\s,]/g, '');

// The CoffeeShop mark: a cup that is also a speech bubble, one drawing on a
// 24 x 24 grid (scripts/renderBrandAssets.mjs at the repository root; the root
// test tests/unit/cupMark.test.ts compares every copy with that script).
const CUP = 'M4.5 9.5h12V15a4.5 4.5 0 0 1-4.5 4.5H9.5L6 22v-3.2A4.5 4.5 0 0 1 4.5 15z';
const HANDLE = 'M16.5 11h1a2.3 2.3 0 0 1 0 4.6h-1';

describe('Android launcher icon', () => {
  const adaptive = ['ic_launcher.xml', 'ic_launcher_round.xml'].map(name =>
    read(path.join(RES, 'mipmap-anydpi-v26', name)),
  );

  it('is the mark, drawn as a vector, on the ink ground', () => {
    for (const xml of adaptive) {
      expect(xml).toContain('<background android:drawable="@color/ic_launcher_background"/>');
      expect(xml).toContain('<foreground android:drawable="@drawable/ic_launcher_foreground"/>');
    }
    const foreground = read(path.join(RES, 'drawable/ic_launcher_foreground.xml'));
    expect(squash(foreground)).toContain(squash(CUP));
    expect(squash(foreground)).toContain(squash(HANDLE));
    expect(foreground).toMatch(/android:viewportWidth="108"/);
    expect(read(path.join(RES, 'values/ic_launcher_background.xml'))).toContain('#221912');
  });

  it('has no leftover picture of the old cup for the foreground', () => {
    const densities: string[] = fs.readdirSync(RES).filter((dir: string) => /^mipmap-.*dpi$/.test(dir));
    expect(densities.length).toBe(5);
    for (const dir of densities) {
      expect(fs.existsSync(path.join(RES, dir, 'ic_launcher_foreground.png'))).toBe(false);
      // Android 7.x has no adaptive icons and still needs these two.
      expect(fs.existsSync(path.join(RES, dir, 'ic_launcher.png'))).toBe(true);
      expect(fs.existsSync(path.join(RES, dir, 'ic_launcher_round.png'))).toBe(true);
    }
  });

  it('stays inside the adaptive-icon safe area (the middle 66 of 108)', () => {
    const foreground = read(path.join(RES, 'drawable/ic_launcher_foreground.xml'));
    const number = (name: string) => Number(new RegExp(`android:${name}="([^"]+)"`).exec(foreground)?.[1]);
    const scale = number('scaleX');
    expect(number('scaleY')).toBe(scale);
    // The drawing's own extent on the 24 grid, strokes included.
    const corners = [[4.5, 1.9], [20.8, 1.9], [4.5, 22], [20.8, 22]];
    for (const [x, y] of corners) {
      const dx = number('translateX') + x * scale - 54;
      const dy = number('translateY') + y * scale - 54;
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(33);
    }
  });

  it('has a one-colour layer, so Android 13+ can tint it to the wallpaper', () => {
    for (const xml of adaptive) {
      expect(xml).toContain('<monochrome android:drawable="@drawable/ic_launcher_monochrome"/>');
    }
    const monochrome = read(path.join(RES, 'drawable/ic_launcher_monochrome.xml'));
    expect(squash(monochrome)).toContain(squash(CUP));
    const colours = Array.from(monochrome.matchAll(/android:(?:fill|stroke)Color="([^"]+)"/g)).map(
      match => match[1].toUpperCase(),
    );
    expect(new Set(colours)).toEqual(new Set(['#FFFFFFFF']));
  });
});

describe('iPhone launch screen', () => {
  const storyboard = read(path.join(IOS, 'LaunchScreen.storyboard'));

  it('shows the mark, not the build tool\'s placeholder text', () => {
    expect(storyboard).not.toContain('Powered by React Native');
    expect(storyboard).not.toContain('CoffeeShopMobile');
    expect(storyboard).not.toContain('<label');
    expect(storyboard).toContain('image="LaunchMark"');
    expect(storyboard).toContain('<color key="backgroundColor" name="LaunchBackground"/>');
  });

  it('has the mark and its ground for light and for dark', () => {
    const images = JSON.parse(read(path.join(IOS, 'Images.xcassets/LaunchMark.imageset/Contents.json'))).images;
    expect(images).toHaveLength(6);
    for (const image of images) {
      expect(fs.existsSync(path.join(IOS, 'Images.xcassets/LaunchMark.imageset', image.filename))).toBe(true);
      expect(Boolean(image.appearances)).toBe(image.filename.includes('-dark'));
    }
    const colours = JSON.parse(read(path.join(IOS, 'Images.xcassets/LaunchBackground.colorset/Contents.json'))).colors;
    const hex = (entry: {color: {components: Record<string, string>}}) =>
      ['red', 'green', 'blue'].map(part => entry.color.components[part].replace('0x', '')).join('');
    expect(hex(colours.find((entry: {appearances?: unknown}) => !entry.appearances))).toBe('F2EBDD');
    expect(hex(colours.find((entry: {appearances?: unknown}) => entry.appearances))).toBe('1A140F');
  });
});

// The name's font. iOS finds a font by the name inside the file, Android by the
// file's name; `YoungSerif-Regular` is both, so one fontFamily string works.
describe('Young Serif, the font of the name', () => {
  const FILE = 'YoungSerif-Regular.ttf';

  it('is bundled for both platforms under its PostScript name', () => {
    const source = fs.readFileSync(path.join(MOBILE, 'assets/fonts', FILE));
    const android = fs.readFileSync(path.join(MOBILE, 'android/app/src/main/assets/fonts', FILE));
    expect(source.length).toBe(106608);
    expect(android.equals(source)).toBe(true);
    expect(read(path.join(IOS, 'Info.plist'))).toContain(`<string>${FILE}</string>`);
    const project = read(path.join(MOBILE, 'ios/CoffeeShopMobile.xcodeproj/project.pbxproj'));
    expect(project).toContain(`/* ${FILE} in Resources */ = {isa = PBXBuildFile;`);
    expect(project).toContain(`path = "../assets/fonts/${FILE}"`);
    expect(project.split(`/* ${FILE} in Resources */`).length - 1).toBe(2);
    expect(read(path.join(MOBILE, 'assets/fonts/OFL-LICENSES.md'))).toContain(FILE);
  });

  it('is asked for by that same name, at its one weight', () => {
    const {wordmarkStyle} = require('../theme/cafeQuotidien');
    expect(wordmarkStyle).toEqual({fontFamily: 'YoungSerif-Regular', fontWeight: '400'});
  });

  it('sets the name on the welcome screen and in the step-2 headline', () => {
    const welcome = read(path.join(MOBILE, 'src/screens/auth/OnboardingScreen.tsx'));
    // Last in the list, after the bold title style it has to override.
    expect(welcome).toContain('style={[styles.title, {color: theme.colors.primary}, wordmarkStyle]}');
    const step = read(path.join(MOBILE, 'src/screens/auth/LandingScreen.tsx'));
    expect(step).toMatch(/<Text testID="landing-wordmark" style=\{wordmarkStyle\}>\s*Coffeeshop\s*<\/Text>/);
  });
});

describe('the cup inside the app', () => {
  it('is the glyph image at three densities', () => {
    for (const suffix of ['', '@2x', '@3x']) {
      expect(fs.existsSync(path.join(MOBILE, `src/assets/brand/cup-glyph${suffix}.png`))).toBe(true);
    }
  });

  it('is never the icon font\'s stock coffee cup', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) {
          if (/(?:name|icon)=["'{]+coffee[a-z-]*["'}]/.test(read(file))) offenders.push(path.relative(MOBILE, file));
        }
      }
    };
    walk(path.join(MOBILE, 'src'));
    expect(offenders).toEqual([]);
  });
});
