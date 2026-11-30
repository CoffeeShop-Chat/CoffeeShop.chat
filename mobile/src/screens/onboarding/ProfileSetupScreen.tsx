import React, {useState, useEffect} from 'react';
import {View, StyleSheet, ScrollView, KeyboardAvoidingView, Platform} from 'react-native';
import {
  Button,
  Text,
  TextInput,
  Surface,
  ProgressBar,
  HelperText,
  Menu,
  TouchableRipple,
} from 'react-native-paper';
import {useUser} from '@contexts/UserContext';
import {useAppTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';
import InterestsSelector from '@components/InterestsSelector';
import LocationSelector, {type LocationData} from '@components/LocationSelector';
import AvatarSelector from '@components/AvatarSelector';
import {
  trackScreenView,
  trackOnboardingStep,
  trackOnboardingCompleted,
} from '@services/analytics';

type Step = 'demographics' | 'interests' | 'bio' | 'location' | 'avatar';

// Age ranges matching backend schema
const AGE_RANGES = ['18-24', '25-34', '35-44', '45-54', '55+'] as const;

// Genders matching backend schema
const GENDERS = ['Male', 'Female', 'Non-binary', 'Prefer not to say'] as const;

export function ProfileSetupScreen() {
  const theme = useAppTheme();
  const {user, setUser} = useUser();

  // Form state
  const [currentStep, setCurrentStep] = useState<Step>('demographics');
  const [ageRange, setAgeRange] = useState('');
  const [gender, setGender] = useState('');
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState<LocationData | null>(null);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Menu visibility state
  const [ageMenuVisible, setAgeMenuVisible] = useState(false);
  const [genderMenuVisible, setGenderMenuVisible] = useState(false);

  // Step configuration
  const steps: Step[] = ['demographics', 'interests', 'bio', 'location', 'avatar'];
  const currentStepIndex = steps.indexOf(currentStep);
  const progress = (currentStepIndex + 1) / steps.length;

  // Track screen view on mount
  useEffect(() => {
    trackScreenView({screen_name: 'ProfileSetup', screen_class: 'ProfileSetupScreen'});
  }, []);

  // Track step changes
  useEffect(() => {
    trackOnboardingStep({
      step: currentStep,
      completed: false,
      interests_selected: selectedInterests.length,
    });
  }, [currentStep, selectedInterests.length]);

  // Validation
  const interestsValid = selectedInterests.length >= 3 && selectedInterests.length <= 5;
  const bioValid = bio.length === 0 || (bio.length >= 20 && bio.length <= 500);

  // Check if current step is valid
  const canProceed = () => {
    switch (currentStep) {
      case 'demographics':
        // Age and gender are optional
        return true;
      case 'interests':
        return interestsValid;
      case 'bio':
        return bioValid;
      case 'location':
        return true;
      case 'avatar':
        return avatarUrl !== '';
      default:
        return false;
    }
  };

  // Handle next step
  const handleNext = () => {
    if (!canProceed()) return;

    const nextIndex = currentStepIndex + 1;
    if (nextIndex < steps.length) {
      setCurrentStep(steps[nextIndex]);
    } else {
      handleSubmit();
    }
  };

  // Handle previous step
  const handleBack = () => {
    const prevIndex = currentStepIndex - 1;
    if (prevIndex >= 0) {
      setCurrentStep(steps[prevIndex]);
    }
  };

  // Handle toggle interest
  const handleToggleInterest = (interest: string) => {
    setSelectedInterests(prev =>
      prev.includes(interest)
        ? prev.filter(i => i !== interest)
        : [...prev, interest],
    );
  };

  // Submit profile
  const handleSubmit = async () => {
    setLoading(true);
    setError(null);
    console.log('Starting profile submission...');

    // Add timeout wrapper
    const timeoutPromise = (promise: Promise<any>, ms: number) => {
      return Promise.race([
        promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Request timed out. Please check your connection.')), ms)
        ),
      ]);
    };

    try {
      // Force refresh CSRF token before submission
      console.log('Refreshing CSRF token...');
      await apiClient.refreshCsrfToken();

      // Step 1: Update profile data via PUT /api/users/profile
      const profileData: Record<string, any> = {
        interests: selectedInterests,
      };
      
      if (ageRange) {
        profileData.ageRange = ageRange;
      }
      if (gender) {
        profileData.gender = gender;
      }
      if (bio) {
        profileData.bio = bio;
      }

      console.log('Profile data to submit:', JSON.stringify(profileData));
      console.log('Calling PUT /api/users/profile...');
      await timeoutPromise(apiClient.put('/api/users/profile', profileData), 15000);
      console.log('Profile updated successfully');

      // Step 2: Update location via PATCH /api/users/me (if location selected)
      if (location?.latitude && location?.longitude) {
        const locationData = {
          latitude: location.latitude,
          longitude: location.longitude,
          city: location.city,
          country: location.country,
        };
        console.log('Updating location:', JSON.stringify(locationData));
        await timeoutPromise(apiClient.patch('/api/users/me', locationData), 15000);
        console.log('Location updated successfully');
      }

      // Track onboarding completion
      trackOnboardingCompleted();

      // Refetch user data
      console.log('Fetching updated user...');
      const updatedUser = await timeoutPromise(apiClient.get<any>('/api/users/me'), 15000);
      console.log('User fetched:', JSON.stringify(updatedUser));
      
      // Update local state - mark profile as complete
      if (updatedUser) {
        setUser({
          ...updatedUser, 
          interests: selectedInterests,
          profileComplete: true,
        });
      }

      // Navigation will automatically redirect to main app
    } catch (err: any) {
      console.error('Profile submission error:', err);
      setError(err.message || 'Failed to save profile. Please try again.');
      setLoading(false);
    }
  };

  // Render step content
  const renderStepContent = () => {
    switch (currentStep) {
      case 'demographics':
        return (
          <View style={styles.stepContent}>
            <Text variant="headlineSmall" style={styles.stepTitle}>
              Tell us about yourself (Optional)
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.stepSubtitle, {color: theme.colors.onSurfaceVariant}]}>
              This helps us connect you with compatible people
            </Text>

            <View style={styles.form}>
              {/* Age Range Dropdown */}
              <View>
                <Menu
                  visible={ageMenuVisible}
                  onDismiss={() => setAgeMenuVisible(false)}
                  anchor={
                    <TouchableRipple
                      onPress={() => setAgeMenuVisible(true)}
                      disabled={loading}>
                      <TextInput
                        label="Age Range (Optional)"
                        value={ageRange || ''}
                        mode="outlined"
                        editable={false}
                        right={<TextInput.Icon icon="chevron-down" />}
                        pointerEvents="none"
                      />
                    </TouchableRipple>
                  }>
                  <Menu.Item
                    onPress={() => {
                      setAgeRange('');
                      setAgeMenuVisible(false);
                    }}
                    title="Skip (not specified)"
                  />
                  {AGE_RANGES.map(range => (
                    <Menu.Item
                      key={range}
                      onPress={() => {
                        setAgeRange(range);
                        setAgeMenuVisible(false);
                      }}
                      title={range}
                    />
                  ))}
                </Menu>
                <HelperText type="info" visible>
                  Optional - select your age range or skip
                </HelperText>
              </View>

              {/* Gender Dropdown */}
              <View>
                <Menu
                  visible={genderMenuVisible}
                  onDismiss={() => setGenderMenuVisible(false)}
                  anchor={
                    <TouchableRipple
                      onPress={() => setGenderMenuVisible(true)}
                      disabled={loading}>
                      <TextInput
                        label="Gender (Optional)"
                        value={gender || ''}
                        mode="outlined"
                        editable={false}
                        right={<TextInput.Icon icon="chevron-down" />}
                        pointerEvents="none"
                      />
                    </TouchableRipple>
                  }>
                  <Menu.Item
                    onPress={() => {
                      setGender('');
                      setGenderMenuVisible(false);
                    }}
                    title="Skip (not specified)"
                  />
                  {GENDERS.map(g => (
                    <Menu.Item
                      key={g}
                      onPress={() => {
                        setGender(g);
                        setGenderMenuVisible(false);
                      }}
                      title={g}
                    />
                  ))}
                </Menu>
                <HelperText type="info" visible>
                  Optional - select your gender or skip
                </HelperText>
              </View>
            </View>
          </View>
        );

      case 'interests':
        return (
          <View style={styles.stepContent}>
            <Text variant="headlineSmall" style={styles.stepTitle}>
              What are your interests?
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.stepSubtitle, {color: theme.colors.onSurfaceVariant}]}>
              We'll match you with people who share similar interests
            </Text>

            <InterestsSelector
              selectedInterests={selectedInterests}
              onToggleInterest={handleToggleInterest}
              minRequired={3}
              maxAllowed={5}
            />
          </View>
        );

      case 'bio':
        return (
          <View style={styles.stepContent}>
            <Text variant="headlineSmall" style={styles.stepTitle}>
              Write a short bio (Optional)
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.stepSubtitle, {color: theme.colors.onSurfaceVariant}]}>
              Tell others about yourself and what you're interested in
            </Text>

            <View style={styles.form}>
              <View>
                <TextInput
                  label="Bio (Optional)"
                  value={bio}
                  onChangeText={setBio}
                  mode="outlined"
                  multiline
                  numberOfLines={6}
                  maxLength={500}
                  disabled={loading}
                  error={bio.length > 0 && bio.length < 20}
                />
                <HelperText type={bio.length === 0 || bio.length >= 20 ? 'info' : 'error'}>
                  {bio.length === 0 ? 'Skip or write 20-500 characters' : `${bio.length}/500 characters (minimum 20)`}
                </HelperText>
              </View>
            </View>
          </View>
        );

      case 'location':
        return (
          <View style={styles.stepContent}>
            <Text variant="headlineSmall" style={styles.stepTitle}>
              Set your location
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.stepSubtitle, {color: theme.colors.onSurfaceVariant}]}>
              Discover people nearby or skip this step
            </Text>

            <LocationSelector value={location} onChange={setLocation} />
          </View>
        );

      case 'avatar':
        return (
          <View style={styles.stepContent}>
            <Text variant="headlineSmall" style={styles.stepTitle}>
              Choose your avatar
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.stepSubtitle, {color: theme.colors.onSurfaceVariant}]}>
              This is how others will recognize you
            </Text>

            <AvatarSelector
              username={user?.username || 'user'}
              currentAvatarUrl={avatarUrl}
              onAvatarChange={setAvatarUrl}
            />
          </View>
        );
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        contentContainerStyle={styles.contentContainer}
        keyboardShouldPersistTaps="handled">
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          {/* Progress Bar */}
          <View style={styles.progressContainer}>
            <Text
              variant="bodySmall"
              style={[styles.progressText, {color: theme.colors.onSurfaceVariant}]}>
              Step {currentStepIndex + 1} of {steps.length}
            </Text>
            <ProgressBar progress={progress} style={styles.progressBar} />
          </View>

          {/* Error Message */}
          {error && (
            <Surface
              style={[styles.errorBox, {backgroundColor: theme.colors.errorContainer}]}>
              <Text style={{color: theme.colors.error}}>{error}</Text>
            </Surface>
          )}

          {/* Step Content */}
          {renderStepContent()}

          {/* Navigation Buttons */}
          <View style={styles.actions}>
            {currentStepIndex > 0 && (
              <Button
                mode="outlined"
                onPress={handleBack}
                disabled={loading}
                style={styles.button}>
                Back
              </Button>
            )}
            <Button
              mode="contained"
              onPress={handleNext}
              disabled={!canProceed() || loading}
              loading={loading}
              style={[styles.button, {flex: 1}]}>
              {currentStepIndex === steps.length - 1 ? 'Complete Setup' : 'Next'}
            </Button>
          </View>
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    padding: 16,
  },
  surface: {
    flex: 1,
    padding: 24,
    borderRadius: 12,
  },
  progressContainer: {
    marginBottom: 24,
  },
  progressText: {
    marginBottom: 8,
  },
  progressBar: {
    height: 8,
    borderRadius: 4,
  },
  errorBox: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  stepContent: {
    flex: 1,
    gap: 16,
  },
  stepTitle: {
    fontWeight: 'bold',
  },
  stepSubtitle: {
    marginTop: -8,
  },
  form: {
    gap: 16,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 24,
  },
  button: {
    borderRadius: 8,
  },
});

export default ProfileSetupScreen;
