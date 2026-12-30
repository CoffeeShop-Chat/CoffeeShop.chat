// What the app stores check in a build. Each rule here is one a store refuses
// or asks about, so a change should fail here and not days later in a review.
export {};

const fs = require('fs');
const path = require('path');

const MOBILE = path.resolve(path.dirname(expect.getState().testPath as string), '../..');
const read = (file: string): string => fs.readFileSync(path.join(MOBILE, file), 'utf8');

const manifest = read('android/app/src/main/AndroidManifest.xml');
const infoPlist = read('ios/CoffeeShopMobile/Info.plist');
const project = read('ios/CoffeeShopMobile.xcodeproj/project.pbxproj');
const gradle = read('android/app/build.gradle');

describe('Android permissions', () => {
  const entries = Array.from(manifest.matchAll(/<uses-permission\s+([^>]*)\/>/g)).map(m => m[1]);
  const name = (entry: string) => /android\.permission\.(\w+)/.exec(entry)?.[1];
  const removed = (entry: string) => entry.includes('tools:node="remove"');

  it('asks only for what the app uses', () => {
    expect(entries.filter(e => !removed(e)).map(name).sort()).toEqual([
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'INTERNET',
      'POST_NOTIFICATIONS',
    ]);
  });

  it('keeps out what libraries would add', () => {
    expect(entries.filter(removed).map(name).sort()).toEqual([
      'READ_EXTERNAL_STORAGE',
      'RECORD_AUDIO',
      'WRITE_EXTERNAL_STORAGE',
    ]);
  });

  it('leaves the microphone out only while voice messages are off', () => {
    const {VOICE_NOTES_ENABLED} = require('../config/features');
    expect(VOICE_NOTES_ENABLED).toBe(false);
  });
});

describe('version', () => {
  it('is the same on Android, iOS and in app.json', () => {
    const version = /versionName "([^"]+)"/.exec(gradle)?.[1];
    const build = /versionCode (\d+)/.exec(gradle)?.[1];
    const all = (key: string) =>
      Array.from(project.matchAll(new RegExp(`${key} = ([^;]+);`, 'g'))).map(m => m[1]);

    expect(JSON.parse(read('app.json')).version).toBe(version);
    expect(all('MARKETING_VERSION')).toEqual([version, version]);
    expect(all('CURRENT_PROJECT_VERSION')).toEqual([build, build]);
  });
});

describe('iOS privacy details', () => {
  const privacy = read('ios/CoffeeShopMobile/PrivacyInfo.xcprivacy');

  it('answers the export question, so uploads are not held for it', () => {
    expect(infoPlist).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  });

  it('says what is collected, and that nothing is used for tracking', () => {
    const types = Array.from(
      privacy.matchAll(/<string>NSPrivacyCollectedDataType(?!Purpose)(\w+)<\/string>/g),
    ).map(m => m[1]);
    expect(types).toEqual(
      expect.arrayContaining(['EmailAddress', 'UserID', 'PreciseLocation', 'EmailsOrTextMessages', 'OtherUserContent']),
    );
    expect(privacy).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
    expect(privacy).not.toMatch(/<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<true\/>/);
  });
});

describe('first screens', () => {
  // Apple may remove apps used primarily for "random or anonymous chat"
  // (guideline 1.2), so the first words a reviewer reads do not promise that.
  it.each(['auth/LandingScreen', 'auth/OnboardingScreen', 'onboarding/LocationScreen'])('%s does not advertise anonymous chat with strangers', screen => {
    const shown = read(`src/screens/${screen}.tsx`).replace(/\{?\/\*[\s\S]*?\*\/\}?|\/\/.*$/gm, '');
    expect(shown).not.toMatch(/strangers|anonymous account/i);
  });
});
