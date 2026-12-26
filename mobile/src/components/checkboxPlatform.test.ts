// react-native-paper draws <Checkbox> with a different component per platform.
// On iOS it is a bare tick: when the box is unticked it draws NOTHING, so the
// 18+ confirmation and "I accept the Terms" looked like plain text with no
// control beside them (found on an iPhone 12, 2026-12-23). Every checkbox in
// the app must therefore ask for the Android drawing, which shows an outlined
// box on both platforms: <Checkbox.Android>, or mode="android" on <Checkbox.Item>.

const fs = require('fs');
const path = require('path');
const SRC: string = path.join(path.dirname(expect.getState().testPath as string), '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry: {name: string; isDirectory(): boolean}) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });
}

const files = sourceFiles(SRC).map(file => ({file: path.relative(SRC, file), text: fs.readFileSync(file, 'utf8')}));

it('finds the checkboxes it is meant to guard', () => {
  const total = files.reduce((n, f) => n + (f.text.match(/<Checkbox[.\s>]/g) ?? []).length, 0);
  expect(total).toBeGreaterThanOrEqual(5);
});

it('never uses the platform-default <Checkbox>, which is invisible on iOS when unticked', () => {
  const offenders = files.filter(f => /<Checkbox[\s>]/.test(f.text)).map(f => f.file);
  expect(offenders).toEqual([]);
});

it('gives every <Checkbox.Item> the Android drawing', () => {
  const offenders: string[] = [];
  for (const f of files) {
    for (const match of f.text.matchAll(/<Checkbox\.Item\b[^>]*>/g)) {
      if (!/mode="android"/.test(match[0])) {
        offenders.push(f.file);
      }
    }
  }
  expect(offenders).toEqual([]);
});
