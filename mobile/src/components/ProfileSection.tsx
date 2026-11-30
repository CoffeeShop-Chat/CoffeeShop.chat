import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Text, Chip, Divider} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {UserWithInterests} from '@shared/schema';
import {isBot} from '@utils/botUtils';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';

interface ProfileSectionProps {
  user: UserWithInterests;
}

export function ProfileSection({user}: ProfileSectionProps) {
  const theme = useAppTheme();

  // Format location
  const formatLocation = () => {
    if (user.city) {
      return user.city;
    }
    if (user.latitude && user.longitude) {
      return `${user.latitude.toFixed(2)}, ${user.longitude.toFixed(2)}`;
    }
    return 'Location not set';
  };

  // Format demographics
  const formatDemographics = () => {
    const parts: string[] = [];

    if (user.ageRange) {
      parts.push(user.ageRange);
    }

    if (user.gender) {
      parts.push(user.gender);
    }

    return parts.length > 0 ? parts.join(' • ') : 'Not specified';
  };

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.surface}]}>
      {/* Bio Section */}
      {user.bio && (
        <>
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>About</Eyebrow>
            <Text variant="bodyMedium" style={[styles.bio, {color: theme.colors.onSurfaceVariant}]}>
              {user.bio}
            </Text>
          </View>
          <Divider style={{backgroundColor: theme.colors.outline}} />
        </>
      )}

      {/* Interests Section — defensively de-duplicated: server data should already
          be unique, but this guards against stale rows and avoids a React
          duplicate-key warning (and a doubled-looking chip list) either way. */}
      {user.interests && user.interests.length > 0 && (
        <>
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Interests</Eyebrow>
            <View style={styles.interestsContainer}>
              {Array.from(new Set(user.interests)).map(interest => (
                <Chip
                  key={interest}
                  mode="outlined"
                  compact
                  style={[styles.chip, {borderColor: theme.colors.outline}]}
                  textStyle={[styles.chipText, {color: theme.colors.onSurface}]}>
                  {interest}
                </Chip>
              ))}
            </View>
          </View>
          <Divider style={{backgroundColor: theme.colors.outline}} />
        </>
      )}

      {/* Location Section */}
      {!isBot(user.username) && (
        <>
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Location</Eyebrow>
            <View style={styles.locationRow}>
              <Icon name="map-marker-outline" size={14} color={theme.colors.onSurfaceVariant} />
              <Text variant="bodyMedium" style={[styles.infoText, {color: theme.colors.onSurfaceVariant}]}>
                {formatLocation()}
              </Text>
            </View>
          </View>
          <Divider style={{backgroundColor: theme.colors.outline}} />
        </>
      )}

      {/* Demographics Section */}
      {!isBot(user.username) && (
        <View style={styles.section}>
          <Eyebrow style={styles.sectionTitle}>Demographics</Eyebrow>
          <Text variant="bodyMedium" style={[styles.infoText, {color: theme.colors.onSurfaceVariant}]}>
            {formatDemographics()}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  section: {
    paddingVertical: 16,
    gap: 8,
  },
  sectionTitle: {
    marginBottom: 4,
  },
  bio: {
    lineHeight: 22,
  },
  interestsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    marginRight: 0,
    marginBottom: 0,
    backgroundColor: 'transparent',
  },
  chipText: {
    fontSize: 12,
  },
  infoText: {},
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});

export default ProfileSection;
