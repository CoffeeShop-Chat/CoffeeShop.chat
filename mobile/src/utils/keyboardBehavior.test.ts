// The value is fixed when the module loads, so each case loads it afresh
// under a different platform.
function behaviorOn(OS: string, Version: number | string) {
  let value: unknown;
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({Platform: {OS, Version}}));
    value = require('./keyboardBehavior').KEYBOARD_BEHAVIOR;
  });
  jest.dontMock('react-native');
  return value;
}

describe('KEYBOARD_BEHAVIOR', () => {
  it('pads on iOS, which never resizes the app for the keyboard', () => {
    expect(behaviorOn('ios', '18.2')).toBe('padding');
  });

  it('does nothing on Android up to 14, where the window is still resized', () => {
    expect(behaviorOn('android', 24)).toBeUndefined();
    expect(behaviorOn('android', 34)).toBeUndefined();
  });

  it('pads from Android 15, where the keyboard would otherwise cover the bottom of the screen', () => {
    expect(behaviorOn('android', 35)).toBe('padding');
    expect(behaviorOn('android', 37)).toBe('padding');
  });
});
