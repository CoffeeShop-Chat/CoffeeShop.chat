import {useState, useCallback, useRef, useEffect} from 'react';
import AudioRecorderPlayer from 'react-native-audio-recorder-player';
import RNFS from 'react-native-fs';
import {discardVoiceFile, voiceCachePath} from './voiceCache';

// react-native-audio-recorder-player v4 exports a ready-made singleton instance
// as its default export (v3 exported the class). Calling `new` on it throws
// `TypeError: constructor is not callable` under Hermes, which crashed every
// screen that mounted this hook. Use the instance directly.
const audioRecorderPlayer = AudioRecorderPlayer;

interface UseAudioPlayerReturn {
  isPlaying: boolean;
  currentPosition: number;
  duration: number;
  play: (audioBase64: string, messageId: string) => Promise<void>;
  pause: () => Promise<void>;
  stop: () => Promise<void>;
  currentlyPlayingId: string | null;
}

export function useAudioPlayer(): UseAudioPlayerReturn {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentPosition, setCurrentPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [currentlyPlayingId, setCurrentlyPlayingId] = useState<string | null>(
    null,
  );

  const tempFilePath = useRef<string>('');

  const play = useCallback(
    async (audioBase64: string, messageId: string) => {
      const path = voiceCachePath('play');
      const previous = tempFilePath.current;
      tempFilePath.current = path;
      try {
        // Stop any current playback
        try {
          await audioRecorderPlayer.stopPlayer();
        } finally {
          if (previous) await RNFS.unlink(previous).catch(() => {});
        }
        if (tempFilePath.current !== path) return;
        audioRecorderPlayer.removePlayBackListener();
        audioRecorderPlayer.removePlaybackEndListener();
        try {
          await RNFS.writeFile(path, audioBase64, 'base64');
        } finally {
          // A pending write may leave bytes even if it rejects after cleanup.
          if (tempFilePath.current !== path) {
            await RNFS.unlink(path).catch(() => {});
          }
        }
        if (tempFilePath.current !== path) return;

        // Start playback
        await audioRecorderPlayer.startPlayer(path);
        if (tempFilePath.current !== path) return;

        // iOS can send the end event just before the last progress tick.
        const finish = () => {
          if (tempFilePath.current !== path) return;
          setIsPlaying(false);
          setCurrentPosition(0);
          setCurrentlyPlayingId(null);
          void discardVoiceFile(tempFilePath, path);
        };
        audioRecorderPlayer.addPlaybackEndListener(finish);
        audioRecorderPlayer.addPlayBackListener(e => {
          if (tempFilePath.current !== path) return;
          setCurrentPosition(Math.floor(e.currentPosition / 1000));
          setDuration(Math.floor(e.duration / 1000));
          if (e.currentPosition >= e.duration && e.duration > 0) finish();
        });

        setIsPlaying(true);
        setCurrentlyPlayingId(messageId);
      } catch {
        if (tempFilePath.current !== path) return;
        await discardVoiceFile(tempFilePath, path);
        setIsPlaying(false);
        setCurrentlyPlayingId(null);
      }
    },
    [],
  );

  const pause = useCallback(async () => {
    try {
      await audioRecorderPlayer.pausePlayer();
      setIsPlaying(false);
    } catch (error) {
      console.error('Pause audio error:', error);
    }
  }, []);

  const stop = useCallback(async () => {
    const path = tempFilePath.current;
    try {
      await audioRecorderPlayer.stopPlayer();
      audioRecorderPlayer.removePlayBackListener();
      audioRecorderPlayer.removePlaybackEndListener();
      setIsPlaying(false);
      setCurrentPosition(0);
      setCurrentlyPlayingId(null);
    } catch {
      console.warn('Could not stop voice playback');
    } finally {
      await discardVoiceFile(tempFilePath, path);
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      audioRecorderPlayer.stopPlayer().catch(() => {});
      audioRecorderPlayer.removePlayBackListener();
      audioRecorderPlayer.removePlaybackEndListener();
      discardVoiceFile(tempFilePath);
    };
  }, []);

  return {
    isPlaying,
    currentPosition,
    duration,
    play,
    pause,
    stop,
    currentlyPlayingId,
  };
}

export default useAudioPlayer;
