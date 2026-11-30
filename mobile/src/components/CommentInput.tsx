import React, {useState} from 'react';
import {View, StyleSheet} from 'react-native';
import {TextInput, IconButton, useTheme} from 'react-native-paper';

interface CommentInputProps {
  onSubmit: (comment: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function CommentInput({
  onSubmit,
  disabled = false,
  placeholder = 'Add a comment...',
}: CommentInputProps) {
  const theme = useTheme();
  const [comment, setComment] = useState('');

  const handleSubmit = () => {
    const trimmedComment = comment.trim();
    if (trimmedComment.length === 0) return;

    onSubmit(trimmedComment);
    setComment('');
  };

  const canSubmit = comment.trim().length > 0 && !disabled;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.outlineVariant,
        },
      ]}>
      <TextInput
        value={comment}
        onChangeText={setComment}
        placeholder={placeholder}
        mode="outlined"
        multiline
        maxLength={200}
        disabled={disabled}
        style={styles.input}
        outlineStyle={styles.inputOutline}
        dense
      />
      <IconButton
        icon="send"
        size={20}
        disabled={!canSubmit}
        onPress={handleSubmit}
        iconColor={canSubmit ? theme.colors.primary : theme.colors.outline}
        style={styles.sendButton}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    gap: 8,
  },
  input: {
    flex: 1,
    maxHeight: 80,
    backgroundColor: 'transparent',
  },
  inputOutline: {
    borderRadius: 20,
  },
  sendButton: {
    margin: 0,
  },
});

export default CommentInput;
