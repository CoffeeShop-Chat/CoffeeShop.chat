import React, {useEffect, useRef, useState} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, Platform} from 'react-native';
import {TextInput, IconButton} from 'react-native-paper';
import {VoiceRecorder} from './VoiceRecorder';
import {useAudioRecorder} from '../hooks/useAudioRecorder';
import {VOICE_NOTES_ENABLED} from '../config/features';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface MessageInputProps {
  onSend: (message: string) => void;
  onSendAudio?: (audioBase64: string, duration: number) => void;
  onTyping?: (isTyping: boolean) => void;
  disabled?: boolean;
  placeholder?: string;
  /** When this changes to a new value, the text box takes the keyboard (a reply was started). */
  focusKey?: string | null;
  /** A message that was not sent, to put back in the box: a new object each time. */
  restore?: {text: string} | null;
}

export function MessageInput({
  onSend,
  onSendAudio,
  onTyping,
  disabled = false,
  placeholder = 'Type a message...',
  focusKey = null,
  restore = null,
}: MessageInputProps) {
  const theme = useAppTheme();
  const inputRef = useRef<{focus: () => void} | null>(null);
  useEffect(() => {
    if (focusKey) inputRef.current?.focus();
  }, [focusKey]);
  const [message, setMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  useEffect(() => {
    if (restore) setMessage(now => (now ? `${restore.text}\n${now}` : restore.text));
  }, [restore]);

  // Voice recording hook
  const {
    isRecording,
    hasDraft,
    recordingDuration,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useAudioRecorder();

  // Handle text change
  const handleChangeText = (text: string) => {
    setMessage(text);

    // Notify parent about typing status
    // Every keystroke is reported, not only the first: the parent thins these
    // out and needs them to know that typing is still going on.
    if (onTyping) {
      if (text.length > 0) {
        if (!isTyping) setIsTyping(true);
        onTyping(true);
      } else if (text.length === 0 && isTyping) {
        setIsTyping(false);
        onTyping(false);
      }
    }
  };

  // Handle send
  const handleSend = () => {
    const trimmedMessage = message.trim();
    if (trimmedMessage.length === 0) return;

    onSend(trimmedMessage);
    setMessage('');

    // Reset typing status
    if (isTyping && onTyping) {
      setIsTyping(false);
      onTyping(false);
    }
  };

  // Handle voice recording toggle
  const handleToggleRecording = async () => {
    if (isRecording) {
      // Stop and get audio data
      const result = await stopRecording();
      if (result && onSendAudio) {
        onSendAudio(result.audioBase64, result.duration);
      }
    } else {
      await startRecording();
    }
  };

  // Handle send while recording (stop and send)
  const handleSendRecording = async () => {
    const result = await stopRecording();
    if (result && onSendAudio) {
      onSendAudio(result.audioBase64, result.duration);
    }
  };

  const canSend = message.trim().length > 0 && !disabled;

  // Keep Send and Cancel available after the microphone stops at the limit.
  if (isRecording || hasDraft) {
    return (
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}>
        <View
          style={[
            styles.container,
            {
              backgroundColor: theme.colors.surface,
              borderTopColor: theme.colors.outline,
            },
          ]}>
          <VoiceRecorder
            isRecording={isRecording}
            hasDraft={hasDraft}
            duration={recordingDuration}
            onToggleRecording={handleToggleRecording}
            onCancel={cancelRecording}
            onSend={handleSendRecording}
            disabled={disabled}
          />
        </View>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}>
      <View
        style={[
          styles.container,
          {
            backgroundColor: theme.colors.surface,
            borderTopColor: theme.colors.outlineVariant,
          },
        ]}>
        {/* Mic button - only show if onSendAudio is provided AND voice is enabled */}
        {onSendAudio && VOICE_NOTES_ENABLED && (
          <IconButton
            icon="microphone"
            size={24}
            disabled={disabled}
            onPress={handleToggleRecording}
            iconColor={theme.colors.primary}
            style={styles.micButton}
          />
        )}
        <TextInput
          ref={inputRef as any}
          value={message}
          onChangeText={handleChangeText}
          placeholder={placeholder}
          mode="outlined"
          multiline
          maxLength={1000}
          disabled={disabled}
          style={styles.input}
          outlineStyle={styles.inputOutline}
          right={
            <TextInput.Affix
              text={`${message.length}/1000`}
              textStyle={[
                styles.charCount,
                {
                  color:
                    message.length > 900
                      ? theme.colors.error
                      : theme.colors.onSurfaceVariant,
                },
              ]}
            />
          }
        />
        <IconButton
          icon="send"
          mode="contained"
          size={24}
          disabled={!canSend}
          onPress={handleSend}
          containerColor={theme.colors.primary}
          iconColor={theme.colors.onPrimary}
          style={styles.sendButton}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    gap: 4,
  },
  input: {
    flex: 1,
    maxHeight: 100,
    backgroundColor: 'transparent',
  },
  inputOutline: {
    borderRadius: 22,
  },
  charCount: {
    fontSize: 10,
  },
  sendButton: {
    margin: 0,
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  micButton: {
    margin: 0,
  },
});

export default MessageInput;
