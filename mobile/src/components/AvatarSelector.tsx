import React, {useEffect} from 'react';
import {View, StyleSheet} from 'react-native';
import {Text, Avatar} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {generateAvatarFromUser} from '@shared/avatarUtils';
import {resolveAvatarUrl} from '@/utils/avatarUrl';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface AvatarSelectorProps {
  username: string;
  currentAvatarUrl?: string;
  onAvatarChange: (avatarUrl: string) => void;
}

export function AvatarSelector({
  username,
  onAvatarChange,
}: AvatarSelectorProps) {
  const theme = useAppTheme();

  // Generate auto avatar URL with fallback for empty username
  const safeUsername = username || 'anonymous';
  const autoAvatarUrl = generateAvatarFromUser({username: safeUsername} as any);

  // Automatically set avatar URL on mount
  useEffect(() => {
    if (autoAvatarUrl) {
      onAvatarChange(autoAvatarUrl);
    }
  }, [autoAvatarUrl, onAvatarChange]);

  return (
    <View style={styles.container}>
      {/* Header */}
      <Text variant="titleMedium" style={{color: theme.colors.onSurface}}>
        Your Avatar
      </Text>
      <Text variant="bodySmall" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
        A unique avatar automatically created from your username
      </Text>

      {/* Avatar Preview */}
      <View style={styles.previewContainer}>
        <View style={[styles.avatarFrame, {borderColor: theme.colors.outline}]}>
          <Avatar.Image
            size={150}
            style={styles.avatarImage}
            source={{uri: resolveAvatarUrl(autoAvatarUrl) ?? undefined}}
          />
        </View>
      </View>

      {/* Username Info */}
      <View style={styles.usernameBox}>
        <Text variant="bodyMedium" style={[styles.usernameLabel, {color: theme.colors.onSurfaceVariant}]}>
          Username:
        </Text>
        <Text variant="titleMedium" style={[styles.username, {color: theme.colors.onSurface}]}>
          {safeUsername}
        </Text>
      </View>

      {/* Info Box */}
      <View style={[styles.infoBox, {backgroundColor: theme.colors.surfaceVariant}]}>
        <Icon
          name="information-outline"
          size={16}
          color={theme.colors.onSurfaceVariant}
          style={styles.infoIcon}
        />
        <Text variant="bodySmall" style={styles.infoText}>
          Your avatar is generated based on your unique username. You can change your avatar anytime from your profile settings.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
  },
  subtitle: {
    marginTop: -12,
  },
  previewContainer: {
    alignItems: 'center',
    paddingVertical: 24,
  },
  avatarFrame: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
  },
  avatarImage: {
    borderRadius: 24,
  },
  usernameBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  usernameLabel: {},
  username: {
    fontWeight: 'bold',
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
  },
  infoIcon: {
    marginTop: 2,
  },
  infoText: {
    flex: 1,
  },
});

export default AvatarSelector;
