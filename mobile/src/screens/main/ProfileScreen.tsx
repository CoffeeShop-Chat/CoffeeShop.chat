import React from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
} from 'react-native';
import {
  Appbar,
  Button,
  ActivityIndicator,
  Text,
} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {useQuery} from '@tanstack/react-query';
import {useUser} from '@contexts/UserContext';
import apiClient from '@services/apiClient';
import type {UserWithInterests} from '@shared/schema';
import {ProfileHeader} from '@components/ProfileHeader';
import {ProfileSection} from '@components/ProfileSection';
import {EmailVerificationBanner} from '@components/EmailVerificationBanner';
import {BadgeProgress} from '@components/BadgeProgress';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {useRetryAfterOffline} from '@/hooks/useRetryAfterOffline';

export function ProfileScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const {user: contextUser} = useUser();

  // Fetch latest profile data
  const {
    data: profileData,
    isLoading,
    isError,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ['profile', contextUser?.id],
    queryFn: async () => {
      return await apiClient.get<UserWithInterests>('/api/users/me');
    },
    enabled: !!contextUser,
  });
  useRetryAfterOffline({failed: isError, loading: isFetching, refetch});

  // Use fetched data if available, otherwise use context user
  const user = profileData || contextUser;

  // Handle edit profile
  const handleEditProfile = () => {
    // @ts-ignore - navigation typing
    navigation.navigate('EditProfile');
  };

  // Handle settings
  const handleSettings = () => {
    // @ts-ignore - navigation typing
    navigation.navigate('Settings');
  };

  // Error state. A refresh that fails keeps the profile already on screen.
  if (isError && !profileData) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header>
          <Appbar.Content title="My Profile" />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <Text variant="bodyLarge" style={[styles.errorText, {color: theme.colors.error}]}>
            Error loading profile
          </Text>
          <Text variant="bodySmall" style={[styles.errorSubtext, {color: theme.colors.onSurfaceVariant}]}>
            {error?.message || 'Something went wrong'}
          </Text>
          <Button mode="contained" onPress={() => refetch()} style={styles.retryButton}>
            Retry
          </Button>
        </View>
      </View>
    );
  }

  // Loading state
  if (isLoading || !user) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Appbar.Header>
          <Appbar.Content title="My Profile" />
        </Appbar.Header>
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
          <Text variant="bodyMedium" style={[styles.loadingText, {color: theme.colors.onSurfaceVariant}]}>
            Loading profile...
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header>
        <Appbar.Content title="My Profile" />
      </Appbar.Header>

      {/* Email Verification Banner */}
      <EmailVerificationBanner />

      {/* Content */}
      <ScrollView
        style={styles.scrollView}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={() => refetch()}
            colors={[theme.colors.primary]}
          />
        }>
        {/* Profile Header */}
        <ProfileHeader
          user={user}
          isOwnProfile={true}
          onEditPress={handleEditProfile}
          onSettingsPress={handleSettings}
        />

        {/* Profile Sections */}
        <ProfileSection user={user} />

        {/* Trivia badge progress */}
        <BadgeProgress />

        {/* Edit Profile Button */}
        <View style={styles.buttonContainer}>
          <Button
            mode="contained"
            onPress={handleEditProfile}
            icon="pencil"
            style={styles.editButton}>
            Edit Profile
          </Button>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  buttonContainer: {
    padding: 16,
    paddingBottom: 32,
  },
  editButton: {
    borderRadius: 14,
  },
});

export default ProfileScreen;
