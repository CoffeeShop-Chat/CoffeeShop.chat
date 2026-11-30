import {useState, useCallback, useRef, useEffect} from 'react';
import {Platform, Alert, PermissionsAndroid} from 'react-native';
import AudioRecorderPlayer, {
  AudioEncoderAndroidType,
  AudioSourceAndroidType,
  AVEncoderAudioQualityIOSType,
  type AudioSet,
} from 'react-native-audio-recorder-player';
import RNFS from 'react-native-fs';

// react-native-audio-recorder-player v4 exports a ready-made singleton instance
// as its default export (v3 exported the class). Calling `new` on it throws
// `TypeError: constructor is not callable` under Hermes. Use the instance directly.
const audioRecorderPlayer = AudioRecorderPlayer;

interface UseAudioRecorderReturn {
  isRecording: boolean;
  recordingDuration: number;
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<{audioBase64: string; duration: number} | null>;
  cancelRecording: () => Promise<void>;
  hasPermission: boolean;
  requestPermission: () => Promise<boolean>;
}

const MAX_DURATION = 30; // 30 seconds max

export function useAudioRecorder(): UseAudioRecorderReturn {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [hasPermission, setHasPermission] = useState(false);
  const recordingPath = useRef<string>('');
  const autoStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Request microphone permission
  const requestPermission = useCallback(async (): Promise<boolean> => {
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          {
            title: 'Microphone Permission',
            message:
              'CoffeeShop needs access to your microphone to record voice messages.',
            buttonNeutral: 'Ask Me Later',
            buttonNegative: 'Cancel',
            buttonPositive: 'OK',
          },
        );
        const isGranted = granted === PermissionsAndroid.RESULTS.GRANTED;
        setHasPermission(isGranted);
        return isGranted;
      } else {
        // iOS permissions are handled through Info.plist
        // The permission dialog will show automatically when recording starts
        setHasPermission(true);
        return true;
      }
    } catch (error) {
      console.error('Permission request error:', error);
      return false;
    }
  }, []);

  // Start recording
  const startRecording = useCallback(async () => {
    if (!hasPermission) {
      const granted = await requestPermission();
      if (!granted) {
        Alert.alert(
          'Permission Required',
          'Microphone access is needed to record voice messages.',
        );
        return;
      }
    }

    try {
      const path = Platform.select({
        ios: `${RNFS.CachesDirectoryPath}/voice_message.m4a`,
        android: `${RNFS.CachesDirectoryPath}/voice_message.mp4`,
      });

      recordingPath.current = path || '';

      // v4 turned AVEncodingOption from a runtime enum into a string-union type,
      // so `AVEncodingOption.aac` is `undefined.aac` at runtime. Use the literal.
      const audioSet: AudioSet = {
        AudioEncoderAndroid: AudioEncoderAndroidType.AAC,
        AudioSourceAndroid: AudioSourceAndroidType.MIC,
        AVEncoderAudioQualityKeyIOS: AVEncoderAudioQualityIOSType.medium,
        AVNumberOfChannelsKeyIOS: 1,
        AVFormatIDKeyIOS: 'aac',
      };

      await audioRecorderPlayer.startRecorder(path, audioSet);

      audioRecorderPlayer.addRecordBackListener(e => {
        const seconds = Math.floor(e.currentPosition / 1000);
        setRecordingDuration(seconds);
      });

      setIsRecording(true);

      // Set up auto-stop at 30 seconds
      autoStopTimer.current = setTimeout(async () => {
        if (isRecording) {
          Alert.alert(
            'Maximum Duration',
            'Voice messages are limited to 30 seconds.',
          );
        }
      }, MAX_DURATION * 1000);
    } catch (error) {
      console.error('Start recording error:', error);
      Alert.alert('Error', 'Failed to start recording');
    }
  }, [hasPermission, requestPermission, isRecording]);

  // Stop recording and return base64 data
  const stopRecording = useCallback(async (): Promise<{
    audioBase64: string;
    duration: number;
  } | null> => {
    try {
      // Clear auto-stop timer
      if (autoStopTimer.current) {
        clearTimeout(autoStopTimer.current);
        autoStopTimer.current = null;
      }

      await audioRecorderPlayer.stopRecorder();
      audioRecorderPlayer.removeRecordBackListener();
      setIsRecording(false);

      const duration = recordingDuration;
      setRecordingDuration(0);

      if (duration < 1) {
        Alert.alert('Too Short', 'Voice message must be at least 1 second.');
        // Clean up file
        if (recordingPath.current) {
          await RNFS.unlink(recordingPath.current).catch(() => {});
        }
        return null;
      }

      // Read file and convert to base64
      const base64Audio = await RNFS.readFile(recordingPath.current, 'base64');

      // Clean up file
      await RNFS.unlink(recordingPath.current).catch(() => {});

      return {
        audioBase64: base64Audio,
        duration,
      };
    } catch (error) {
      console.error('Stop recording error:', error);
      return null;
    }
  }, [recordingDuration]);

  // Cancel recording without saving
  const cancelRecording = useCallback(async () => {
    try {
      // Clear auto-stop timer
      if (autoStopTimer.current) {
        clearTimeout(autoStopTimer.current);
        autoStopTimer.current = null;
      }

      await audioRecorderPlayer.stopRecorder();
      audioRecorderPlayer.removeRecordBackListener();
      setIsRecording(false);
      setRecordingDuration(0);

      if (recordingPath.current) {
        await RNFS.unlink(recordingPath.current).catch(() => {});
      }
    } catch (error) {
      console.error('Cancel recording error:', error);
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (autoStopTimer.current) {
        clearTimeout(autoStopTimer.current);
      }
      audioRecorderPlayer.stopRecorder().catch(() => {});
      audioRecorderPlayer.removeRecordBackListener();
    };
  }, []);

  // Check permission on mount
  useEffect(() => {
    const checkPermission = async () => {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        );
        setHasPermission(granted);
      } else {
        // iOS - assume permission will be requested when needed
        setHasPermission(true);
      }
    };
    checkPermission();
  }, []);

  return {
    isRecording,
    recordingDuration,
    startRecording,
    stopRecording,
    cancelRecording,
    hasPermission,
    requestPermission,
  };
}

export default useAudioRecorder;
