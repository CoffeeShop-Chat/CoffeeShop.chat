import React, {useEffect, useRef} from 'react';
import {View, StyleSheet, Animated, Platform} from 'react-native';
import {IconButton, Text, useTheme, Surface} from 'react-native-paper';
import {MAX_VOICE_SECONDS} from '../hooks/voiceCache';

interface VoiceRecorderProps {
  hasDraft: boolean;
  isRecording: boolean;
  duration: number;
  onToggleRecording: () => void;
  onCancel: () => void;
  onSend: () => void;
  disabled?: boolean;
}

export function VoiceRecorder({
  isRecording,
  hasDraft,
  duration,
  onToggleRecording,
  onCancel,
  onSend,
  disabled = false,
}: VoiceRecorderProps) {
  const theme = useTheme();
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // Pulsing animation for recording indicator
  useEffect(() => {
    if (isRecording) {
      const animation = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.3,
            duration: 500,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 500,
            useNativeDriver: true,
          }),
        ]),
      );
      animation.start();
      return () => animation.stop();
    } else {
      pulseAnim.setValue(1);
    }
  }, [isRecording, pulseAnim]);

  const formatDuration = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Show just the mic button when not recording
  if (!isRecording && !hasDraft) {
    return (
      <IconButton
        icon="microphone"
        size={24}
        disabled={disabled}
        onPress={onToggleRecording}
        iconColor={theme.colors.primary}
        style={styles.micButton}
      />
    );
  }

  // A stopped draft has no live microphone indicator or Stop button.
  return (
    <Surface
      style={[
        styles.recordingContainer,
        {backgroundColor: theme.colors.errorContainer},
      ]}
      elevation={2}>
      <IconButton
        icon="close"
        size={20}
        onPress={onCancel}
        iconColor={theme.colors.error}
        style={styles.iconButton}
      />

      <View style={styles.recordingIndicator}>
        {isRecording && (
          <Animated.View
            style={[
              styles.recordingDot,
              {
                backgroundColor: theme.colors.error,
                transform: [{scale: pulseAnim}],
              },
            ]}
          />
        )}
        <Text
          style={[styles.duration, {color: theme.colors.onErrorContainer}]}
          variant="bodyMedium">
          {hasDraft ? 'Ready to send · ' : ''}
          {formatDuration(duration)} / {formatDuration(MAX_VOICE_SECONDS)}
        </Text>
      </View>

      {isRecording && (
        <IconButton
          icon="stop"
          size={24}
          onPress={onToggleRecording}
          iconColor={theme.colors.error}
          style={styles.iconButton}
        />
      )}

      <IconButton
        icon="send"
        size={24}
        onPress={onSend}
        iconColor={theme.colors.primary}
        style={styles.iconButton}
      />
    </Surface>
  );
}

const styles = StyleSheet.create({
  micButton: {
    margin: 0,
  },
  recordingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: 24,
    marginHorizontal: 8,
    marginVertical: 8,
  },
  recordingIndicator: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 8,
  },
  recordingDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  duration: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 14,
  },
  iconButton: {
    margin: 0,
  },
});

export default VoiceRecorder;
