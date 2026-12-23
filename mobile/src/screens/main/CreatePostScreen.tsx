import React, {useState, useEffect} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, Alert} from 'react-native';
import {
  Appbar,
  TextInput,
  Button,
  Surface,
  Text,
  Icon,
} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {useMutation, useQueryClient} from '@tanstack/react-query';
import apiClient from '@services/apiClient';
import type {Post, UserWithInterests} from '@shared/schema';
import {useUser} from '@contexts/UserContext';
import {trackScreenView, trackFeedPostCreated} from '@services/analytics';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {KEYBOARD_BEHAVIOR} from '@utils/keyboardBehavior';

export function CreatePostScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const queryClient = useQueryClient();

  const {user, setUser} = useUser();
  const [content, setContent] = useState('');

  // Track screen view on mount
  useEffect(() => {
    trackScreenView({screen_name: 'CreatePost', screen_class: 'CreatePostScreen'});
  }, []);

  // Create post mutation
  const createPostMutation = useMutation({
    mutationFn: async (postData: {content: string}) => {
      return await apiClient.post<Post>('/api/posts', {
        ...postData,
        expectedLocationVersion: user?.locationVersion,
      });
    },
    onSuccess: (newPost) => {
      // Track post creation
      trackFeedPostCreated({
        post_id: newPost?.id,
        content_length: content.trim().length,
      });

      // Invalidate posts query to refresh feed
      queryClient.invalidateQueries({queryKey: ['posts']});

      // Navigate back
      navigation.goBack();

      // Show success message
      Alert.alert('Success', 'Your post has been published!');
    },
    onError: async (err: any) => {
      if (err.message?.startsWith('409:')) {
        try {
          const current = await apiClient.get<UserWithInterests>('/api/users/me');
          if (current.id === user?.id) setUser(current);
        } catch {
          Alert.alert('Check your location', 'Reconnect and confirm your location before trying again.');
          return;
        }
      }
      Alert.alert('Error', err.message || 'Failed to create post');
    },
  });

  // Handle publish
  const handlePublish = () => {
    const trimmedContent = content.trim();
    if (trimmedContent.length === 0) {
      Alert.alert('Error', 'Please enter some content for your post');
      return;
    }

    if (trimmedContent.length > 200) {
      Alert.alert('Error', 'Post content must be 200 characters or less');
      return;
    }

    createPostMutation.mutate({content: trimmedContent});
  };

  const isContentValid = content.trim().length > 0 && content.length <= 200;
  const canPublish = isContentValid && !createPostMutation.isPending;

  // Counter tone: neutral → warn as it fills → error past the cap.
  const counterColor =
    content.length > 200
      ? theme.colors.error
      : content.length > 180
      ? theme.colors.warnText
      : theme.colors.onSurfaceVariant;

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={KEYBOARD_BEHAVIOR}>
      {/* Header */}
      <Appbar.Header>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <Appbar.Content title="Create Post" />
        <Appbar.Action
          icon="check"
          onPress={handlePublish}
          disabled={!canPublish}
        />
      </Appbar.Header>

      {/* Content */}
      <View style={styles.content}>
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={0}>
          {/* Post Input */}
          <TextInput
            value={content}
            onChangeText={setContent}
            placeholder="What's on your mind?"
            mode="outlined"
            multiline
            numberOfLines={8}
            maxLength={200}
            disabled={createPostMutation.isPending}
            style={styles.textInput}
            autoFocus
          />
          <Text
            variant="labelSmall"
            style={[styles.counter, {color: counterColor}]}>
            {`${content.length}/200 characters`}
          </Text>
        </Surface>

        {/* Confirmed posting destination */}
        <View
          style={[
            styles.infoBox,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.outline,
            },
          ]}>
          <Icon source="map-marker" size={16} color={theme.colors.onSurfaceVariant} />
          <Text
            variant="bodySmall"
            style={[styles.infoText, {color: theme.colors.onSurfaceVariant}]}>
            {user?.city
              ? `Posting from ${user.city}, ${user.country}`
              : user?.latitude != null && user?.longitude != null
              ? 'Posting nearby · GPS'
              : 'Posting globally'}
          </Text>
        </View>

        {user?.newAccountPostLimit != null && (
          <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
            New accounts can publish {user.newAccountPostLimit} posts every 15 minutes.
          </Text>
        )}
        {/* Publish Button */}
        <Button
          mode="contained"
          onPress={handlePublish}
          disabled={!canPublish}
          loading={createPostMutation.isPending}
          style={styles.publishButton}>
          Publish Post
        </Button>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    padding: 16,
    gap: 12,
  },
  surface: {
    padding: 16,
    borderRadius: 18,
    gap: 8,
  },
  textInput: {
    backgroundColor: 'transparent',
    minHeight: 120,
  },
  counter: {
    alignSelf: 'flex-end',
    fontSize: 11,
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 48,
  },
  infoText: {
    flexShrink: 1,
  },
  publishButton: {
    borderRadius: 8,
  },
});

export default CreatePostScreen;
