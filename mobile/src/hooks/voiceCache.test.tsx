import React from 'react';
import renderer, {act} from 'react-test-renderer';
import Audio from 'react-native-audio-recorder-player';
import RNFS from 'react-native-fs';
import {PermissionsAndroid, Platform} from 'react-native';
import {useAudioPlayer} from './useAudioPlayer';
import {useAudioRecorder} from './useAudioRecorder';

let player: ReturnType<typeof useAudioPlayer>;
let recorder: ReturnType<typeof useAudioRecorder>;
let tree: renderer.ReactTestRenderer;

function Probe() {
  player = useAudioPlayer();
  recorder = useAudioRecorder();
  return null;
}

beforeEach(async () => {
  jest.clearAllMocks();
  await act(async () => {
    tree = renderer.create(<Probe />);
  });
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('replaces playback files without using remote message IDs as paths', async () => {
  await act(async () => player.play('YQ==', 'chat/id'));
  const first = jest.mocked(RNFS.writeFile).mock.calls[0][0];
  expect(first).toMatch(/^\/tmp\/caches\/voice_play_\d+_\d+\.(m4a|mp4)$/);
  await act(async () => player.play('Yg==', 'chat/id'));
  const second = jest.mocked(RNFS.writeFile).mock.calls[1][0];
  expect(second).not.toBe(first);
  expect(RNFS.unlink).toHaveBeenCalledWith(first);
  expect(RNFS.unlink).not.toHaveBeenCalledWith(second);
  await act(async () => player.stop());
  expect(RNFS.unlink).toHaveBeenCalledWith(second);
});

it('cleans up when iOS signals the end before the last progress tick', async () => {
  const progress = jest.spyOn(Audio, 'addPlayBackListener');
  const ended = jest.spyOn(Audio, 'addPlaybackEndListener');
  await act(async () => player.play('YQ==', 'msg'));
  const file = jest.mocked(RNFS.writeFile).mock.calls[0][0];
  const tick = progress.mock.calls[0][0];
  const finish = ended.mock.calls[0][0];
  act(() => tick({currentPosition: 2440, duration: 2500}));
  expect(player.isPlaying).toBe(true);
  expect(player.currentPosition).toBe(2);
  act(() => finish({currentPosition: 2500, duration: 2500}));
  expect(player.isPlaying).toBe(false);
  expect(player.currentPosition).toBe(0);
  expect(player.currentlyPlayingId).toBeNull();
  expect(RNFS.unlink).toHaveBeenCalledWith(file);
  act(() => tick({currentPosition: 2500, duration: 2500}));
  expect(RNFS.unlink).toHaveBeenCalledTimes(1);
});

it('ignores a delayed end event from the previous voice message', async () => {
  const ended = jest.spyOn(Audio, 'addPlaybackEndListener');
  await act(async () => player.play('YQ==', 'first'));
  const finishFirst = ended.mock.calls[0][0];
  await act(async () => player.play('Yg==', 'second'));
  act(() => finishFirst({currentPosition: 2500, duration: 2500}));
  expect(player.isPlaying).toBe(true);
  expect(player.currentlyPlayingId).toBe('second');
  expect(RNFS.unlink).not.toHaveBeenCalledWith(
    jest.mocked(RNFS.writeFile).mock.calls[1][0],
  );
});

it('discards the playback file if the native player fails', async () => {
  jest
    .spyOn(Audio, 'startPlayer')
    .mockRejectedValueOnce(new Error('player unavailable'));
  await act(async () => player.play('YQ==', 'msg'));
  expect(RNFS.unlink).toHaveBeenCalledWith(
    jest.mocked(RNFS.writeFile).mock.calls[0][0],
  );
  expect(player.isPlaying).toBe(false);
});

it('discards an unfinished recording when leaving the screen', async () => {
  const start = jest.spyOn(Audio, 'startRecorder');
  await act(async () => recorder.startRecording());
  expect(recorder.isRecording).toBe(true);
  await act(async () => tree.unmount());
  expect(RNFS.unlink).toHaveBeenCalledWith(start.mock.calls[0][0]);
});

it.each([true, false])(
  'cleans up the recording after a read (success %s)',
  async success => {
    const subscribe = jest.spyOn(Audio, 'addRecordBackListener');
    await act(async () => recorder.startRecording());
    act(() =>
      subscribe.mock.calls[0][0]({currentPosition: 2000, isRecording: true}),
    );
    if (success) jest.mocked(RNFS.readFile).mockResolvedValueOnce('YQ==');
    else
      jest
        .mocked(RNFS.readFile)
        .mockRejectedValueOnce(new Error('read failed'));
    await act(async () => {
      const result = await recorder.stopRecording();
      expect(result).toEqual(
        success ? {audioBase64: 'YQ==', duration: 2} : null,
      );
    });
    expect(RNFS.unlink).toHaveBeenCalledWith(
      jest.mocked(RNFS.readFile).mock.calls[0][0],
    );
  },
);

it('ignores a microphone grant after leaving the screen', async () => {
  await act(async () => tree.unmount());
  const previousOS = Platform.OS;
  try {
    Object.defineProperty(Platform, 'OS', {
      value: 'android',
      configurable: true,
    });
    jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    let grant!: () => void;
    jest.spyOn(PermissionsAndroid, 'request').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          grant = () => resolve(PermissionsAndroid.RESULTS.GRANTED);
        }),
    );
    const start = jest.spyOn(Audio, 'startRecorder');
    await act(async () => {
      tree = renderer.create(<Probe />);
    });
    const pending = recorder.startRecording();
    await act(async () => tree.unmount());
    grant();
    await pending;
    expect(start).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(Platform, 'OS', {
      value: previousOS,
      configurable: true,
    });
  }
});

it('stops and removes a recording whose native start completes after unmount', async () => {
  let finish!: () => void;
  const start = jest.spyOn(Audio, 'startRecorder').mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () => resolve('started');
      }),
  );
  const stop = jest.spyOn(Audio, 'stopRecorder');
  const pending = recorder.startRecording();
  await act(async () => tree.unmount());
  finish();
  await pending;
  expect(stop).toHaveBeenCalledTimes(1);
  expect(RNFS.unlink).toHaveBeenCalledWith(start.mock.calls[0][0]);
});

it('stops at 30 seconds and only reads the draft when the user sends it', async () => {
  jest.useFakeTimers();
  const stop = jest.spyOn(Audio, 'stopRecorder');
  await act(async () => recorder.startRecording());
  await act(async () => {
    await jest.advanceTimersByTimeAsync(29999);
  });
  expect(stop).not.toHaveBeenCalled();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(recorder.isRecording).toBe(false);
  expect(recorder.hasDraft).toBe(true);
  expect(recorder.recordingDuration).toBe(30);
  expect(RNFS.readFile).not.toHaveBeenCalled();
  expect(RNFS.unlink).not.toHaveBeenCalled();
  jest.mocked(RNFS.readFile).mockResolvedValueOnce('YWJj');
  await act(async () => {
    const sends = await Promise.all([
      recorder.stopRecording(),
      recorder.stopRecording(),
    ]);
    expect(sends).toEqual([{audioBase64: 'YWJj', duration: 30}, null]);
  });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(RNFS.readFile).toHaveBeenCalledTimes(1);
  expect(RNFS.unlink).toHaveBeenCalledTimes(1);
  expect(recorder.hasDraft).toBe(false);
});

it('can discard a draft when the native duration callback beats the timer', async () => {
  jest.useFakeTimers();
  const stop = jest.spyOn(Audio, 'stopRecorder');
  const listen = jest.spyOn(Audio, 'addRecordBackListener');
  await act(async () => recorder.startRecording());
  await act(async () => {
    listen.mock.calls[0][0]({currentPosition: 30200, isRecording: true});
  });
  expect(recorder.hasDraft).toBe(true);
  await act(async () => recorder.cancelRecording());
  await act(async () => {
    await jest.advanceTimersByTimeAsync(31000);
  });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(recorder.hasDraft).toBe(false);
  expect(RNFS.readFile).not.toHaveBeenCalled();
  expect(RNFS.unlink).toHaveBeenCalledTimes(1);
});

it('removes a partial file when a write rejects after leaving the screen', async () => {
  let fail!: () => void;
  jest.mocked(RNFS.writeFile).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error('device full'));
      }),
  );
  let pending!: Promise<void>;
  await act(async () => {
    pending = player.play('YQ==', 'msg');
  });
  const path = jest.mocked(RNFS.writeFile).mock.calls[0][0];
  await act(async () => tree.unmount());
  jest.mocked(RNFS.unlink).mockClear();
  fail();
  await pending;
  expect(RNFS.unlink).toHaveBeenCalledWith(path);
});
