import React, {useState, useRef} from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import {
  Appbar,
  TextInput,
  Button,
  Surface,
  HelperText,
  Divider,
  Text,
  SegmentedButtons,
} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {useMutation, useQueryClient} from '@tanstack/react-query';
import {useUser} from '@contexts/UserContext';
import apiClient from '@services/apiClient';
import {AGE_RANGES, GENDERS, type UserWithInterests} from '@shared/schema';
import {generateAvatarFromUser} from '@shared/avatarUtils';
import InterestsSelector from '@components/InterestsSelector';
import LocationSelector, {type LocationData} from '@components/LocationSelector';
import AvatarSelector from '@components/AvatarSelector';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';

/**
 * The exact payload PATCH /api/users/me expects per selector state. The 'city'
 * payload must OMIT the latitude/longitude keys (absent, not null): the
 * handler's coord branches run after its city branch, so explicit nulls would
 * clobber the server-filled spoofed city coordinates.
 * Returns null when the selection hasn't changed (don't rewrite identical
 * values on every unrelated profile edit).
 */
export function buildLocationPatch(
  loc: LocationData,
  initial: LocationData,
): Record<string, number | string | null> | null {
  const unchanged =
    loc.type === initial.type &&
    (loc.type !== 'city' || (loc.city === initial.city && loc.country === initial.country)) &&
    (loc.type !== 'gps' ||
      (loc.latitude === initial.latitude && loc.longitude === initial.longitude));
  if (unchanged) {
    return null;
  }
  if (loc.type === 'gps' && loc.latitude != null && loc.longitude != null) {
    return {latitude: loc.latitude, longitude: loc.longitude, city: null, country: null};
  }
  if (loc.type === 'city' && loc.city && loc.country) {
    return {city: loc.city, country: loc.country};
  }
  return {latitude: null, longitude: null, city: null, country: null};
}

export function EditProfileScreen() {
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const {user, setUser} = useUser();
  const theme = useAppTheme();
  // Café idiom: paint the SELECTED SegmentedButtons segment with the primary
  // (crema) fill — the same treatment onboarding's LandingScreen uses.
  const segmentedTheme = {
    colors: {
      secondaryContainer: theme.colors.primary,
      onSecondaryContainer: theme.colors.onPrimary,
    },
  };

  // AvatarSelector auto-derives the avatar from the username and writes that same
  // value back on mount, so seeding both the state and the snapshot with it keeps
  // avatarUrl a stable, non-user-editable field that never trips the dirty check.
  const autoAvatarUrl = generateAvatarFromUser({username: user?.username || 'user'});

  // Form state - initialize with current user data
  const [bio, setBio] = useState(user?.bio || '');
  const [ageRange, setAgeRange] = useState(user?.ageRange || '');
  const [gender, setGender] = useState(user?.gender || '');
  const [selectedInterests, setSelectedInterests] = useState<string[]>(
    user?.interests || [],
  );
  const [location, setLocation] = useState<LocationData>(() => {
    if (user?.city) {
      return {type: 'city', city: user.city, country: user.country ?? undefined};
    }
    if (user?.latitude && user?.longitude) {
      return {type: 'gps', latitude: user.latitude, longitude: user.longitude};
    }
    // A global user is a valid state, not a missing one — this is what
    // un-bricks Edit Profile for location-less accounts.
    return {type: 'none'};
  });
  const [avatarUrl, setAvatarUrl] = useState(autoAvatarUrl);
  // Snapshots of the persisted state, for change detection at save time.
  const initialLocationRef = useRef<LocationData>(location);
  const initialProfileRef = useRef({
    bio: user?.bio || '',
    ageRange: user?.ageRange || '',
    gender: user?.gender || '',
    interests: [...(user?.interests || [])].sort(),
    avatarUrl: autoAvatarUrl,
  });

  // Validation — every field is now OPTIONAL, to match onboarding (which
  // collects no bio, lets age/gender be skipped, and requires only 2 interests).
  // The SELECT-only controls below can only emit a canonical enum value or '',
  // so there is no free-form age/gender left to validate here.
  const bioValid = bio.length === 0 || (bio.length >= 20 && bio.length <= 200);
  const interestsValid = selectedInterests.length >= 2;

  // Dirty tracking — Save is enabled only when something actually changed. This
  // closes the "Save stays greyed on a location-only edit" bug: location is now
  // part of the comparison (via buildLocationPatch), not ignored.
  const initial = initialProfileRef.current;
  const interestsChanged =
    selectedInterests.length !== initial.interests.length ||
    [...selectedInterests].sort().some((v, i) => v !== initial.interests[i]);
  const dirty =
    bio !== initial.bio ||
    ageRange !== initial.ageRange ||
    gender !== initial.gender ||
    avatarUrl !== initial.avatarUrl ||
    interestsChanged ||
    buildLocationPatch(location, initialLocationRef.current) !== null;

  const canSave = dirty && bioValid && interestsValid;

  // Update profile mutation
  const updateProfileMutation = useMutation({
    mutationFn: async () => {
      // Profile fields + interests go through the one real endpoint (same as
      // web's ProfileTab). The previous PUT /api/user and POST
      // /api/users/interests calls don't exist on the server — every save
      // 404'd before ever reaching the location update. avatarUrl is
      // server-managed (regenerated when gender/ageRange change), never
      // client-writable.
      //
      // bio + interests are always sent (the server reads an omitted bio as a
      // clear). ageRange/gender are sent ONLY when the user changed them: a
      // legacy account may still carry a free-form value (a raw age like "25",
      // free-text gender) that predates these SELECT-only controls, and the
      // server now rejects any non-enum demographic — so re-sending an untouched
      // legacy value would 400 the whole save. Omitting it leaves it intact.
      const payload: Record<string, unknown> = {
        bio,
        interests: selectedInterests,
      };
      if (ageRange !== initial.ageRange) {
        payload.ageRange = ageRange;
      }
      if (gender !== initial.gender) {
        payload.gender = gender;
      }
      await apiClient.put('/api/users/profile', payload);

      // Location: PATCH /api/users/me is the one endpoint that models all three
      // states (POST /api/users/location can only set GPS and rejects nulls —
      // the old code silently dropped 'city' and no-op'd on 'none').
      const patch = buildLocationPatch(location, initialLocationRef.current);
      if (patch) {
        await apiClient.patch('/api/users/me', patch);
      }

      // Refetch user data
      const updatedUser = await apiClient.get<UserWithInterests>('/api/users/me');
      return updatedUser;
    },
    onSuccess: updatedUser => {
      // Update user context
      setUser(updatedUser);

      // Invalidate profile query
      queryClient.invalidateQueries({queryKey: ['profile', user?.id]});

      // Show success message
      Alert.alert('Success', 'Your profile has been updated!', [
        {text: 'OK', onPress: () => navigation.goBack()},
      ]);
    },
    onError: (err: any) => {
      Alert.alert('Error', err.message || 'Failed to update profile');
    },
  });

  // Handle toggle interest
  const handleToggleInterest = (interest: string) => {
    setSelectedInterests(prev =>
      prev.includes(interest)
        ? prev.filter(i => i !== interest)
        : [...prev, interest],
    );
  };

  // Handle save
  const handleSave = () => {
    if (!canSave) {
      Alert.alert('Error', 'Please fill in all required fields correctly');
      return;
    }
    updateProfileMutation.mutate();
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header */}
      <Appbar.Header>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <Appbar.Content title="Edit Profile" />
        <Appbar.Action
          icon="check"
          onPress={handleSave}
          disabled={!canSave || updateProfileMutation.isPending}
        />
      </Appbar.Header>

      {/* Content */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled">
        <Surface style={[styles.surface, {backgroundColor: theme.colors.surface}]} elevation={0}>
          {/* Avatar Section */}
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Avatar</Eyebrow>
            <AvatarSelector
              username={user?.username || 'user'}
              currentAvatarUrl={avatarUrl}
              onAvatarChange={setAvatarUrl}
            />
          </View>

          <Divider style={{backgroundColor: theme.colors.outline}} />

          {/* Demographics Section */}
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Demographics</Eyebrow>
            <View style={styles.form}>
              {/* Age — SELECT-only (matches onboarding). A legacy free-form
                  value renders with no segment selected until a bucket is
                  picked; "Skip" clears back to unspecified. The two rows share
                  one value/handler, so only the row holding the chosen value
                  highlights it. */}
              <View style={styles.field}>
                <Text variant="bodyMedium">Age Range</Text>
                <SegmentedButtons
                  value={ageRange}
                  onValueChange={setAgeRange}
                  theme={segmentedTheme}
                  density="small"
                  buttons={[
                    {value: '', label: 'Skip'},
                    ...AGE_RANGES.slice(0, 4).map(range => ({
                      value: range,
                      label: range,
                    })),
                  ]}
                />
                <SegmentedButtons
                  value={ageRange}
                  onValueChange={setAgeRange}
                  theme={segmentedTheme}
                  density="small"
                  buttons={AGE_RANGES.slice(4).map(range => ({
                    value: range,
                    label: range,
                  }))}
                />
              </View>

              {/* Gender — SELECT-only (matches onboarding). */}
              <View style={styles.field}>
                <Text variant="bodyMedium">Gender</Text>
                <SegmentedButtons
                  value={gender}
                  onValueChange={setGender}
                  theme={segmentedTheme}
                  density="small"
                  buttons={[
                    {value: '', label: 'Skip'},
                    ...GENDERS.slice(0, 3).map(g => ({value: g, label: g})),
                  ]}
                />
                <SegmentedButtons
                  value={gender}
                  onValueChange={setGender}
                  theme={segmentedTheme}
                  density="small"
                  buttons={GENDERS.slice(3).map(g => ({value: g, label: g}))}
                />
              </View>
            </View>
          </View>

          <Divider style={{backgroundColor: theme.colors.outline}} />

          {/* Bio Section */}
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Bio</Eyebrow>
            <View>
              <TextInput
                label="About you"
                value={bio}
                onChangeText={setBio}
                mode="outlined"
                multiline
                numberOfLines={6}
                maxLength={200}
                disabled={updateProfileMutation.isPending}
                error={bio.length > 0 && !bioValid}
              />
              <HelperText type={bioValid || bio.length === 0 ? 'info' : 'error'}>
                {bio.length}/200 characters (minimum 20)
              </HelperText>
            </View>
          </View>

          <Divider style={{backgroundColor: theme.colors.outline}} />

          {/* Interests Section */}
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Interests</Eyebrow>
            <InterestsSelector
              selectedInterests={selectedInterests}
              onToggleInterest={handleToggleInterest}
              minRequired={2}
              maxAllowed={10}
            />
          </View>

          <Divider style={{backgroundColor: theme.colors.outline}} />

          {/* Location Section */}
          <View style={styles.section}>
            <Eyebrow style={styles.sectionTitle}>Location</Eyebrow>
            <LocationSelector value={location} onChange={setLocation} />
          </View>
        </Surface>

        {/* Save Button */}
        <Button
          testID="edit-profile-save"
          mode="contained"
          onPress={handleSave}
          disabled={!canSave || updateProfileMutation.isPending}
          loading={updateProfileMutation.isPending}
          style={styles.saveButton}
          icon="check">
          Save Changes
        </Button>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 24,
  },
  surface: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  section: {
    paddingVertical: 16,
    gap: 12,
  },
  sectionTitle: {
    marginBottom: 4,
  },
  form: {
    gap: 16,
  },
  field: {
    gap: 8,
  },
  saveButton: {
    marginHorizontal: 16,
    marginTop: 16,
    borderRadius: 14,
  },
});

export default EditProfileScreen;
