import {useState, useCallback, useRef, useEffect} from 'react';
import {Platform} from 'react-native';
import AudioRecorderPlayer from 'react-native-audio-recorder-player';
import RNFS from 'react-native-fs';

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
      try {
        // Stop any current playback
        await audioRecorderPlayer.stopPlayer();
        audioRecorderPlayer.removePlayBackListener();

        // Write base64 to temp file
        const path = Platform.select({
          ios: `${RNFS.CachesDirectoryPath}/playback_${messageId}.m4a`,
          android: `${RNFS.CachesDirectoryPath}/playback_${messageId}.mp4`,
        });

        tempFilePath.current = path || '';
        await RNFS.writeFile(path!, audioBase64, 'base64');

        // Start playback
        await audioRecorderPlayer.startPlayer(path);

        audioRecorderPlayer.addPlayBackListener(e => {
          setCurrentPosition(Math.floor(e.currentPosition / 1000));
          setDuration(Math.floor(e.duration / 1000));

          if (e.currentPosition >= e.duration && e.duration > 0) {
            setIsPlaying(false);
            setCurrentPosition(0);
            setCurrentlyPlayingId(null);
            // Clean up temp file
            if (tempFilePath.current) {
              RNFS.unlink(tempFilePath.current).catch(() => {});
            }
          }
        });

        setIsPlaying(true);
        setCurrentlyPlayingId(messageId);
      } catch (error) {
        console.error('Play audio error:', error);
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
    try {
      await audioRecorderPlayer.stopPlayer();
      audioRecorderPlayer.removePlayBackListener();
      setIsPlaying(false);
      setCurrentPosition(0);
      setCurrentlyPlayingId(null);

      // Clean up temp file
      if (tempFilePath.current) {
        await RNFS.unlink(tempFilePath.current).catch(() => {});
      }
    } catch (error) {
      console.error('Stop audio error:', error);
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      audioRecorderPlayer.stopPlayer().catch(() => {});
      audioRecorderPlayer.removePlayBackListener();
      if (tempFilePath.current) {
        RNFS.unlink(tempFilePath.current).catch(() => {});
      }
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
