import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import AudioRecorderPlayer from 'react-native-audio-recorder-player';
import {useAudioPlayer} from './useAudioPlayer';
import {useAudioRecorder} from './useAudioRecorder';

// Regression cover for the ChatScreen crash (`TypeError: constructor is not
// callable` under Hermes). react-native-audio-recorder-player v4 ships a
// singleton INSTANCE as its default export — v3 shipped the class — so the old
// `new AudioRecorderPlayer()` inside these hooks threw during render, taking
// down every screen that mounted them (Chats → TriviaBot, Discover → any user).

describe('react-native-audio-recorder-player default export', () => {
  it('is a ready-made instance, not a constructable class', () => {
    expect(typeof AudioRecorderPlayer).toBe('object');
    expect(typeof AudioRecorderPlayer.startPlayer).toBe('function');
    expect(typeof AudioRecorderPlayer.startRecorder).toBe('function');
    // The exact failure mode the hooks used to hit.
    expect(() => new (AudioRecorderPlayer as any)()).toThrow();
  });
});

function PlayerProbe() {
  const {isPlaying, currentlyPlayingId} = useAudioPlayer();
  return <Text>{`${isPlaying}:${String(currentlyPlayingId)}`}</Text>;
}

function RecorderProbe() {
  const {isRecording, recordingDuration} = useAudioRecorder();
  return <Text>{`${isRecording}:${recordingDuration}`}</Text>;
}

describe('audio hooks mount without throwing', () => {
  it('useAudioPlayer renders (ChatScreen mounts this on every open)', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PlayerProbe />);
    });
    expect(tree.root.findByType(Text).props.children).toBe('false:null');
    act(() => tree.unmount());
  });

  it('useAudioRecorder renders (MessageInput mounts this inside ChatScreen)', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<RecorderProbe />);
    });
    expect(tree.root.findByType(Text).props.children).toBe('false:0');
    act(() => tree.unmount());
  });
});
