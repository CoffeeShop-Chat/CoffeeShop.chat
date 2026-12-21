import React from 'react';
import renderer, {act} from 'react-test-renderer';
import Audio from 'react-native-audio-recorder-player';
import RNFS from 'react-native-fs';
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

it('discards the playback file if the native player fails', async () => {
  jest.spyOn(Audio, 'startPlayer').mockRejectedValueOnce(new Error('player unavailable'));
  await act(async () => player.play('YQ==', 'msg'));
  expect(RNFS.unlink).toHaveBeenCalledWith(jest.mocked(RNFS.writeFile).mock.calls[0][0]);
  expect(player.isPlaying).toBe(false);
});

it('discards an unfinished recording when leaving the screen', async () => {
  const start = jest.spyOn(Audio, 'startRecorder');
  await act(async () => recorder.startRecording());
  expect(recorder.isRecording).toBe(true);
  await act(async () => tree.unmount());
  expect(RNFS.unlink).toHaveBeenCalledWith(start.mock.calls[0][0]);
});

it.each([true, false])('cleans up the recording after a read (success %s)', async success => {
  const subscribe = jest.spyOn(Audio, 'addRecordBackListener');
  await act(async () => recorder.startRecording());
  act(() => subscribe.mock.calls[0][0]({currentPosition: 2000, isRecording: true}));
  if (success) jest.mocked(RNFS.readFile).mockResolvedValueOnce('YQ==');
  else jest.mocked(RNFS.readFile).mockRejectedValueOnce(new Error('read failed'));
  await act(async () => {
    const result = await recorder.stopRecording();
    expect(result).toEqual(success ? {audioBase64: 'YQ==', duration: 2} : null);
  });
  expect(RNFS.unlink).toHaveBeenCalledWith(jest.mocked(RNFS.readFile).mock.calls[0][0]);
});
