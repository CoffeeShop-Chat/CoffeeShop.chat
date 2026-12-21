import {useState, useCallback, useRef, useEffect} from 'react';
import {Platform, Alert, PermissionsAndroid} from 'react-native';
import AudioRecorderPlayer, {
  AudioEncoderAndroidType,
  AudioSourceAndroidType,
  AVEncoderAudioQualityIOSType,
  type AudioSet,
} from 'react-native-audio-recorder-player';
import RNFS from 'react-native-fs';
import {MAX_VOICE_SECONDS, voiceCachePath} from './voiceCache';

interface Recording {
  path: string;
  seconds: number;
  started?: boolean;
  sending?: boolean;
  timer?: ReturnType<typeof setTimeout>;
  stopping?: Promise<void>;
}

// The limit, Send and screen cleanup may coincide. Stop the singleton once.
function stopMicrophone(recording: Recording): Promise<void> {
  if (!recording.stopping) {
    if (recording.timer != null) clearTimeout(recording.timer);
    AudioRecorderPlayer.removeRecordBackListener();
    recording.stopping = AudioRecorderPlayer.stopRecorder().then(() => {});
  }
  return recording.stopping;
}

async function discardRecording(recording: Recording) {
  if (recording.started) await stopMicrophone(recording).catch(() => {});
  if (recording.path) await RNFS.unlink(recording.path).catch(() => {});
}

export function useAudioRecorder() {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'ready'>('idle');
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [hasPermission, setHasPermission] = useState(false);
  const active = useRef<Recording | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    if (Platform.OS === 'android') {
      PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
        .then(granted => {
          if (mounted.current && !active.current) setHasPermission(granted);
        })
        .catch(() => {});
    } else {
      // iOS requests access when the native recorder starts.
      setHasPermission(true);
    }
    return () => {
      mounted.current = false;
      const recording = active.current;
      active.current = null;
      // A pending native start owns its cleanup until it resolves.
      if (recording?.started) discardRecording(recording);
    };
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    try {
      const result = await PermissionsAndroid.request(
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
      const granted = result === PermissionsAndroid.RESULTS.GRANTED;
      if (mounted.current) setHasPermission(granted);
      return granted;
    } catch {
      return false;
    }
  }, []);

  const reset = useCallback((recording: Recording) => {
    if (active.current !== recording) return;
    active.current = null;
    setPhase('idle');
    setRecordingDuration(0);
  }, []);

  const startRecording = useCallback(async () => {
    if (!mounted.current || active.current) return;
    const recording: Recording = {path: '', seconds: 0};
    active.current = recording;
    const granted = hasPermission || (await requestPermission());
    if (active.current !== recording) return;
    if (!granted) {
      reset(recording);
      Alert.alert(
        'Permission Required',
        'Microphone access is needed to record voice messages.',
      );
      return;
    }

    recording.path = voiceCachePath('record');
    try {
      const audioSet: AudioSet = {
        AudioEncoderAndroid: AudioEncoderAndroidType.AAC,
        AudioSourceAndroid: AudioSourceAndroidType.MIC,
        AVEncoderAudioQualityKeyIOS: AVEncoderAudioQualityIOSType.medium,
        AVNumberOfChannelsKeyIOS: 1,
        AVFormatIDKeyIOS: 'aac',
      };
      await AudioRecorderPlayer.startRecorder(recording.path, audioSet);
      recording.started = true;
      if (active.current !== recording) {
        await discardRecording(recording);
        return;
      }

      // Preserve the stopped clip until the user explicitly sends or discards it.
      const finishAtLimit = async () => {
        if (active.current !== recording || recording.stopping) return;
        recording.seconds = MAX_VOICE_SECONDS;
        setRecordingDuration(MAX_VOICE_SECONDS);
        try {
          await stopMicrophone(recording);
          if (active.current === recording) setPhase('ready');
        } catch {
          if (active.current !== recording) return;
          reset(recording);
          await discardRecording(recording);
          Alert.alert('Error', 'Could not finish recording.');
        }
      };
      setPhase('recording');
      recording.timer = setTimeout(finishAtLimit, MAX_VOICE_SECONDS * 1000);
      AudioRecorderPlayer.addRecordBackListener(({currentPosition}) => {
        if (active.current !== recording || recording.stopping) return;
        if (currentPosition >= MAX_VOICE_SECONDS * 1000) {
          finishAtLimit();
          return;
        }
        recording.seconds = Math.floor(currentPosition / 1000);
        setRecordingDuration(recording.seconds);
      });
    } catch {
      if (active.current === recording) {
        reset(recording);
        Alert.alert('Error', 'Failed to start recording');
      }
      await discardRecording(recording);
    }
  }, [hasPermission, requestPermission, reset]);

  const stopRecording = useCallback(async () => {
    const recording = active.current;
    if (!recording?.started || recording.sending) return null;
    recording.sending = true;
    try {
      await stopMicrophone(recording);
      if (active.current !== recording) return null;
      if (recording.seconds < 1) {
        Alert.alert('Too Short', 'Voice message must be at least 1 second.');
        return null;
      }
      const audioBase64 = await RNFS.readFile(recording.path, 'base64');
      if (active.current !== recording) return null;
      return {audioBase64, duration: recording.seconds};
    } catch {
      return null;
    } finally {
      reset(recording);
      await discardRecording(recording);
    }
  }, [reset]);

  const cancelRecording = useCallback(async () => {
    const recording = active.current;
    if (!recording) return;
    reset(recording);
    if (recording.started) await discardRecording(recording);
  }, [reset]);

  return {
    isRecording: phase === 'recording',
    hasDraft: phase === 'ready',
    recordingDuration,
    startRecording,
    stopRecording,
    cancelRecording,
    hasPermission,
    requestPermission,
  };
}

export default useAudioRecorder;
