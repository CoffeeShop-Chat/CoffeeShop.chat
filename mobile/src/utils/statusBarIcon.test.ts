// A module, so these names do not collide with other test files' top-level ones.
export {};

const fs = require('fs');
const path = require('path');

const ANDROID_MAIN = path.resolve(
  path.dirname(expect.getState().testPath as string),
  '../../android/app/src/main',
);
const manifest = fs.readFileSync(path.join(ANDROID_MAIN, 'AndroidManifest.xml'), 'utf8');

// Android keeps only the SHAPE of a notification icon and drops its colours.
// The app used to hand it the full-colour launcher icon, so the status bar
// showed a blank rounded square (reported 2026-12-25). The notification icon
// must be its own single-colour glyph on a transparent ground.
describe('Android status bar icon', () => {
  const resource = /default_notification_icon"\s+android:resource="([^"]+)"/.exec(manifest)?.[1];

  it('is a drawable of its own, not the launcher icon', () => {
    expect(resource).toBe('@drawable/ic_stat_coffeeshop');
    expect(manifest).not.toMatch(/default_notification_icon"\s+android:resource="@mipmap/);
  });

  it('is a 24 dp vector in one colour, so nothing is lost when Android flattens it', () => {
    const file = path.join(ANDROID_MAIN, 'res/drawable/ic_stat_coffeeshop.xml');
    expect(fs.existsSync(file)).toBe(true);
    const xml: string = fs.readFileSync(file, 'utf8');
    expect(xml).toContain('<vector');
    expect(xml).toMatch(/android:width="24dp"/);
    expect(xml).toMatch(/android:height="24dp"/);
    expect(xml).toMatch(/android:viewportWidth="24"/);
    const colours = Array.from(xml.matchAll(/android:(?:fill|stroke)Color="([^"]+)"/g)).map(
      match => match[1].toUpperCase(),
    );
    expect(colours.length).toBeGreaterThan(0);
    // White for the shape, fully transparent for "no fill"; nothing else.
    expect(colours.every(colour => colour === '#FFFFFFFF' || colour === '#00000000')).toBe(true);
  });

  it('takes the crema accent in the notification shade', () => {
    expect(manifest).toMatch(
      /default_notification_color"\s+android:resource="@color\/notification_color"/,
    );
    const colors: string = fs.readFileSync(path.join(ANDROID_MAIN, 'res/values/colors.xml'), 'utf8');
    expect(/<color name="notification_color">([^<]+)</.exec(colors)?.[1]).toBe('#C8623B');
  });
});
