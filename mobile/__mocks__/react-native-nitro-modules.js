/**
 * react-native-nitro-modules resolves a TurboModule at import time
 * (`TurboModuleRegistry.getEnforcing('NitroModules')`), which throws under Jest
 * because there is no native binary. react-native-audio-recorder-player v4 is
 * built on Nitro, so importing it in a test blows up without this mock.
 *
 * Jest picks this up automatically for the node_modules package of the same
 * name (no jest.mock() call needed). The stub hands back an inert hybrid object
 * so the audio hooks can mount, register/remove listeners, and clean up.
 */
const noop = () => {};
const resolved = () => Promise.resolve('');

const hybridObject = {
  startRecorder: resolved,
  pauseRecorder: resolved,
  resumeRecorder: resolved,
  stopRecorder: resolved,
  startPlayer: resolved,
  stopPlayer: resolved,
  pausePlayer: resolved,
  resumePlayer: resolved,
  seekToPlayer: resolved,
  setVolume: resolved,
  setPlaybackSpeed: resolved,
  setSubscriptionDuration: noop,
  addRecordBackListener: noop,
  removeRecordBackListener: noop,
  addPlayBackListener: noop,
  removePlayBackListener: noop,
  addPlaybackEndListener: noop,
  removePlaybackEndListener: noop,
  mmss: () => '00:00',
  mmssss: () => '00:00:00',
};

module.exports = {
  NitroModules: {
    createHybridObject: () => hybridObject,
    box: value => value,
  },
  getHybridObjectConstructor: () => function HybridObject() {},
};
