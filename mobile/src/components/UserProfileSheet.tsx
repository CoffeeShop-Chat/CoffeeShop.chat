import React from 'react';
import {
  View,
  StyleSheet,
  Modal,
  ScrollView,
  Alert,
} from 'react-native';
import {
  IconButton,
  Button,
  ActivityIndicator,
  Text,
} from 'react-native-paper';
import {useQuery} from '@tanstack/react-query';
import apiClient from '@services/apiClient';
import type {UserWithInterests} from '@shared/schema';
import {ProfileHeader} from './ProfileHeader';
import {ProfileSection} from './ProfileSection';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface UserProfileSheetProps {
  userId: string;
  visible: boolean;
  onClose: () => void;
  onMessage?: (userId: string) => void;
  onRate?: (userId: string) => void;
  onReport?: (userId: string) => void;
  onIgnore?: (userId: string) => void;
}

export function UserProfileSheet({
  userId,
  visible,
  onClose,
  onMessage,
  onRate,
  onReport,
  onIgnore,
}: UserProfileSheetProps) {
  const theme = useAppTheme();

  // Fetch user profile
  const {
    data: user,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['user', userId],
    queryFn: async () => {
      return await apiClient.get<UserWithInterests>(`/api/users/${userId}`);
    },
    enabled: visible && !!userId,
  });

  // Handle message
  const handleMessage = () => {
    onClose();
    if (onMessage) {
      onMessage(userId);
    }
  };

  // Handle rate
  const handleRate = () => {
    if (onRate) {
      onRate(userId);
    }
  };

  // Handle report
  const handleReport = () => {
    onClose();
    if (onReport) {
      onReport(userId);
    }
  };

  // Handle ignore
  const handleIgnore = () => {
    if (onIgnore) {
      Alert.alert(
        'Ignore User',
        'Are you sure you want to ignore this user? You will no longer see their posts or messages.',
        [
          {text: 'Cancel', style: 'cancel'},
          {
            text: 'Ignore',
            style: 'destructive',
            onPress: () => {
              onIgnore(userId);
              onClose();
            },
          },
        ],
      );
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        {/* Header */}
        <View style={[styles.header, {backgroundColor: theme.colors.surface}]}>
          <View
            style={[styles.dragHandle, {backgroundColor: theme.colors.onSurfaceVariant}]}
          />
          <IconButton
            icon="close"
            size={24}
            onPress={onClose}
            style={styles.closeButton}
          />
        </View>

        {/* Content */}
        {isLoading ? (
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" />
            <Text
              variant="bodyMedium"
              style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
              Loading profile...
            </Text>
          </View>
        ) : isError || !user ? (
          <View style={styles.centerContainer}>
            <Text
              variant="bodyLarge"
              style={[styles.errorText, {color: theme.colors.error}]}>
              Error loading profile
            </Text>
            <Text
              variant="bodySmall"
              style={[styles.errorSubtext, {color: theme.colors.onSurfaceVariant}]}>
              {error?.message || 'Something went wrong'}
            </Text>
            <Button mode="contained" onPress={() => refetch()} style={styles.retryButton}>
              Retry
            </Button>
          </View>
        ) : (
          <>
            <ScrollView style={styles.scrollView}>
              {/* Profile Header */}
              <ProfileHeader user={user} isOwnProfile={false} />

              {/* Profile Sections */}
              <ProfileSection user={user} />
            </ScrollView>

            {/* Action Buttons */}
            <View
              style={[
                styles.actions,
                {
                  backgroundColor: theme.colors.surface,
                  borderTopColor: theme.colors.outline,
                },
              ]}>
              <Button
                mode="contained"
                onPress={handleMessage}
                icon="message"
                style={[styles.actionButton, styles.primaryButton]}>
                Message
              </Button>

              <View style={styles.secondaryActions}>
                <Button
                  mode="outlined"
                  onPress={handleRate}
                  icon="star"
                  style={styles.actionButton}>
                  Rate
                </Button>

                <IconButton
                  icon="flag"
                  size={20}
                  onPress={handleReport}
                  iconColor={theme.colors.error}
                  style={[styles.iconButton, {borderColor: theme.colors.outline}]}
                />

                <IconButton
                  icon="cancel"
                  size={20}
                  onPress={handleIgnore}
                  iconColor={theme.colors.error}
                  style={[styles.iconButton, {borderColor: theme.colors.outline}]}
                />
              </View>
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 8,
  },
  dragHandle: {
    position: 'absolute',
    top: 6,
    left: '50%',
    marginLeft: -22,
    width: 44,
    height: 4,
    borderRadius: 2,
    opacity: 0.5,
  },
  closeButton: {
    margin: 0,
  },
  scrollView: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 16,
  },
  errorText: {
    fontWeight: '600',
    marginBottom: 8,
  },
  errorSubtext: {
    textAlign: 'center',
    marginBottom: 16,
  },
  retryButton: {
    marginTop: 8,
  },
  actions: {
    padding: 16,
    borderTopWidth: 1,
    gap: 12,
  },
  primaryButton: {
    borderRadius: 8,
  },
  secondaryActions: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  actionButton: {
    flex: 1,
    borderRadius: 8,
  },
  iconButton: {
    margin: 0,
    borderWidth: 1,
  },
});

export default UserProfileSheet;
