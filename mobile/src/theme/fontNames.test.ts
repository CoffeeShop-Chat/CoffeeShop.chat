// Android finds a bundled font by its FILE name, iOS by the PostScript name
// inside the file. Only a file named after its PostScript name works on both
// with one `fontFamily` string. Three of the four fonts were not, so no iPhone
// build up to 1.7 (11) ever showed them: iOS falls back to its own font without
// a word (found on a simulator, 2027-01-01).
export {}; // a module of its own: other tests declare the same names

const fs = require('fs');
const path = require('path');

const mobile = path.resolve(path.dirname(expect.getState().testPath as string), '..', '..');
const FONTS = path.join(mobile, 'assets', 'fonts');
const ANDROID = path.join(mobile, 'android', 'app', 'src', 'main', 'assets', 'fonts');
const ttfs = (dir: string): string[] => fs.readdirSync(dir).filter((f: string) => f.endsWith('.ttf')).sort();

/** Name id 6 of the font's `name` table. */
function postScriptName(file: string): string | undefined {
  const b = fs.readFileSync(file);
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    if (b.toString('latin1', at, at + 4) !== 'name') continue;
    const table = b.readUInt32BE(at + 8);
    const strings = table + b.readUInt16BE(table + 4);
    for (let n = 0; n < b.readUInt16BE(table + 2); n++) {
      const rec = table + 6 + n * 12;
      if (b.readUInt16BE(rec + 6) !== 6) continue;
      const start = strings + b.readUInt16BE(rec + 10);
      return b.toString('latin1', start, start + b.readUInt16BE(rec + 8)).replace(/\0/g, '');
    }
  }
  return undefined;
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e: any) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sources(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [fs.readFileSync(full, 'utf8')] : [];
  });
}

it('every bundled font file is named after its PostScript name', () => {
  for (const file of ttfs(FONTS)) {
    expect(`${postScriptName(path.join(FONTS, file))}.ttf`).toBe(file);
  }
});

it('Android carries the same files and iOS registers them', () => {
  const plist: string = fs.readFileSync(path.join(mobile, 'ios', 'CoffeeShopMobile', 'Info.plist'), 'utf8');
  const project: string = fs.readFileSync(
    path.join(mobile, 'ios', 'CoffeeShopMobile.xcodeproj', 'project.pbxproj'), 'utf8');
  expect(ttfs(ANDROID)).toEqual(ttfs(FONTS));
  for (const file of ttfs(FONTS)) {
    expect(plist).toContain(`<string>${file}</string>`);
    expect(project).toContain(`${file} in Resources`);
  }
});

it('the app asks only for fonts it carries', () => {
  const known = new Set([...ttfs(FONTS).map(f => f.replace('.ttf', '')), 'monospace']);
  const asked = new Set(
    sources(path.join(mobile, 'src')).flatMap(s => [...s.matchAll(/fontFamily:\s*'([^']+)'/g)].map(m => m[1])),
  );
  expect(asked.size).toBeGreaterThan(3);
  expect([...asked].filter(name => !known.has(name))).toEqual([]);
});
