import React from 'react';
import {View, StyleSheet, TouchableOpacity, Platform} from 'react-native';
import {Text, useTheme, ProgressBar} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

interface AudioPlayerProps {
  duration: number;
  isPlaying: boolean;
  currentPosition: number;
  onPlayPause: () => void;
  isOwnMessage: boolean;
}

export function AudioPlayer({
  duration,
  isPlaying,
  currentPosition,
  onPlayPause,
  isOwnMessage,
}: AudioPlayerProps) {
  const theme = useTheme();

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const progress = duration > 0 ? currentPosition / duration : 0;

  const iconColor = isOwnMessage
    ? theme.colors.onPrimary
    : theme.colors.onSurfaceVariant;
  const progressColor = isOwnMessage
    ? theme.colors.onPrimary
    : theme.colors.primary;
  const trackColor = isOwnMessage
    ? `${theme.colors.onPrimary}40`
    : `${theme.colors.onSurfaceVariant}40`;

  return (
    <View style={styles.container}>
      <TouchableOpacity onPress={onPlayPause} style={styles.playButton}>
        <Icon name={isPlaying ? 'pause' : 'play'} size={28} color={iconColor} />
      </TouchableOpacity>

      <View style={styles.progressContainer}>
        <ProgressBar
          progress={progress}
          color={progressColor}
          style={[styles.progressBar, {backgroundColor: trackColor}]}
        />
        <View style={styles.timeContainer}>
          <Text style={[styles.time, {color: iconColor, opacity: 0.8}]}>
            {formatTime(isPlaying ? currentPosition : 0)}
          </Text>
          <Text style={[styles.time, {color: iconColor, opacity: 0.8}]}>
            {formatTime(duration)}
          </Text>
        </View>
      </View>

      <Icon
        name="microphone"
        size={16}
        color={iconColor}
        style={{opacity: 0.6}}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 180,
    paddingVertical: 4,
  },
  playButton: {
    padding: 4,
  },
  progressContainer: {
    flex: 1,
  },
  progressBar: {
    height: 4,
    borderRadius: 2,
  },
  timeContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  time: {
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
});

export default AudioPlayer;
