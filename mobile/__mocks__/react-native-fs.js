/**
 * react-native-fs builds a NativeEventEmitter over a native module at import
 * time, which throws under Jest (no native binary). The audio hooks import it
 * for temp-file read/write, so tests that mount them need this stub.
 *
 * Jest applies this automatically for the node_modules package of the same name.
 */
module.exports = {
  CachesDirectoryPath: '/tmp/caches',
  DocumentDirectoryPath: '/tmp/documents',
  DownloadDirectoryPath: '/tmp/downloads',
  TemporaryDirectoryPath: '/tmp',
  readFile: jest.fn(() => Promise.resolve('')),
  writeFile: jest.fn(() => Promise.resolve()),
  unlink: jest.fn(() => Promise.resolve()),
  exists: jest.fn(() => Promise.resolve(true)),
  mkdir: jest.fn(() => Promise.resolve()),
};
