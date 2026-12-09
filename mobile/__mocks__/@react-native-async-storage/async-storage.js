/**
 * AsyncStorage has no native binary under Jest and throws at import time.
 * services/serverStore.ts imports it and is itself imported by most of the app,
 * so without this stub nearly every suite would have to mock AsyncStorage by
 * hand. This is the library's own in-memory mock.
 *
 * Jest applies this automatically for the node_modules package of the same
 * name. A suite that cares what is stored still declares its own
 * `jest.mock('@react-native-async-storage/async-storage', factory)`.
 */
module.exports = require('@react-native-async-storage/async-storage/jest/async-storage-mock');
