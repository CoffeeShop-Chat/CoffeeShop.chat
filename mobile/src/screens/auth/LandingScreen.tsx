import React, {useState} from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  KeyboardAvoidingView,
  Pressable,
} from 'react-native';
import {
  Text,
  TextInput,
  Button,
  Checkbox,
  SegmentedButtons,
  IconButton,
  Chip,
} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {generateUsername} from '@utils/usernameGenerator';
import {INTERESTS, AGE_RANGES, GENDERS} from '@shared/schema';
import {useAppTheme, wordmarkStyle} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {CupGlyph} from '@components/CupGlyph';
import {TablesFullNotice} from '@components/TablesFullNotice';
import {KEYBOARD_BEHAVIOR} from '@utils/keyboardBehavior';

interface LandingScreenProps {
  onStartBrewing: (userData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
  }) => void;
  onShowLogin: () => void;
}

export function LandingScreen({onStartBrewing, onShowLogin}: LandingScreenProps) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const segmentedTheme = {
    colors: {
      secondaryContainer: theme.colors.primary,
      onSecondaryContainer: theme.colors.onPrimary,
    },
  };
  const [username, setUsername] = useState(generateUsername());
  const [isEditingUsername, setIsEditingUsername] = useState(false);
  const [ageRange, setAgeRange] = useState<string>('');
  const [gender, setGender] = useState<string>('');
  const [lookingFor, setLookingFor] = useState('');
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [ageAttested, setAgeAttested] = useState(false);

  const toggleInterest = (interestId: string) => {
    if (selectedInterests.includes(interestId)) {
      setSelectedInterests(selectedInterests.filter(id => id !== interestId));
    } else if (selectedInterests.length < 5) {
      setSelectedInterests([...selectedInterests, interestId]);
    }
  };

  const handleStartBrewing = () => {
    if (selectedInterests.length < 2 || !ageAttested) return;

    onStartBrewing({
      username,
      ageRange: ageRange || undefined,
      gender: gender || undefined,
      lookingFor: lookingFor.trim() || undefined,
      interests: selectedInterests,
      ageAttested,
    });
  };

  const canProceed = selectedInterests.length >= 2 && ageAttested;

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, {paddingTop: insets.top + 8}]}
        keyboardShouldPersistTaps="handled">
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.loginButton}>
            <Button mode="text" textColor={theme.colors.cremaText} onPress={onShowLogin}>
              Login
            </Button>
          </View>

          <Eyebrow>step 02 / 04</Eyebrow>

          <View
            style={[styles.iconContainer, {backgroundColor: theme.colors.primaryContainer}]}>
            <CupGlyph size={40} color={theme.colors.cremaText} testID="landing-cup" />
          </View>
          <Text variant="headlineMedium" style={styles.title}>
            Welcome to{' '}
            <Text testID="landing-wordmark" style={wordmarkStyle}>
              Coffeeshop
            </Text>
            !
          </Text>
          <Text
            variant="bodyMedium"
            style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            Connect with strangers over virtual coffee
          </Text>
        </View>

        {/* Username Section */}
        <View style={styles.section}>
          <Eyebrow style={styles.sectionTitle}>Your Username</Eyebrow>
          {!isEditingUsername ? (
            <View
              style={[styles.usernameDisplay, {backgroundColor: theme.colors.surfaceVariant}]}>
              <Text variant="bodyLarge" style={styles.username}>
                {username}
              </Text>
              <IconButton
                icon="pencil"
                size={16}
                onPress={() => setIsEditingUsername(true)}
              />
            </View>
          ) : (
            <View style={styles.usernameEdit}>
              <TextInput
                mode="flat"
                value={username}
                onChangeText={setUsername}
                maxLength={15}
                autoFocus
                dense
                style={[styles.usernameInput, {backgroundColor: 'transparent'}]}
                underlineColor={theme.colors.outline}
                activeUnderlineColor={theme.colors.primary}
              />
              <IconButton
                icon="check"
                size={20}
                onPress={() => setIsEditingUsername(false)}
              />
            </View>
          )}
          <Button
            mode="text"
            textColor={theme.colors.cremaText}
            onPress={() => setUsername(generateUsername())}
            style={styles.regenerateButton}>
            Generate New
          </Button>
        </View>

        {/* Demographics Section (Optional) */}
        <View style={styles.section}>
          <Text variant="titleSmall" style={styles.sectionTitle}>
            Demographics (Optional)
          </Text>

          {/* Age Range */}
          <View style={styles.field}>
            <Text variant="bodyMedium">Age Range</Text>
            <SegmentedButtons
              value={ageRange}
              onValueChange={setAgeRange}
              theme={segmentedTheme}
              buttons={[
                {value: '', label: 'Skip'},
                ...AGE_RANGES.slice(0, 4).map(range => ({
                  value: range,
                  label: range,
                })),
              ]}
              style={styles.segmented}
              density="small"
            />
          </View>

          {/* Gender */}
          <View style={styles.field}>
            <Text variant="bodyMedium">Gender</Text>
            <SegmentedButtons
              value={gender}
              onValueChange={setGender}
              theme={segmentedTheme}
              buttons={[
                {value: '', label: 'Skip'},
                ...GENDERS.slice(0, 3).map(g => ({
                  value: g,
                  label: g.charAt(0).toUpperCase() + g.slice(1),
                })),
              ]}
              style={styles.segmented}
              density="small"
            />
          </View>
        </View>

        {/* Looking For Section (Optional) */}
        <View style={styles.section}>
          <Eyebrow style={styles.sectionTitle}>What are you looking for? (Optional)</Eyebrow>
          <TextInput
            mode="flat"
            value={lookingFor}
            onChangeText={setLookingFor}
            maxLength={50}
            placeholder="e.g., Deep conversations, making friends..."
            multiline
            numberOfLines={2}
            style={[styles.bioInput, {backgroundColor: 'transparent'}]}
            underlineColor={theme.colors.outline}
            activeUnderlineColor={theme.colors.primary}
          />
          <Text
            variant="bodySmall"
            style={[styles.charCount, {color: theme.colors.onSurfaceVariant}]}>
            {lookingFor.length}/50
          </Text>
        </View>

        {/* Interests Section */}
        <View style={styles.section}>
          <Text variant="titleSmall" style={styles.sectionTitle}>
            Select Your Interests
          </Text>
          <Text
            variant="bodySmall"
            style={[styles.interestsSubtitle, {color: theme.colors.onSurfaceVariant}]}>
            Choose at least 2 (max 5)
          </Text>
          <Text
            variant="bodyMedium"
            style={[
              styles.interestsCount,
              {
                color:
                  selectedInterests.length >= 2
                    ? theme.colors.primary
                    : theme.colors.error,
              },
            ]}>
            {selectedInterests.length} / 5 selected
          </Text>

          <View style={styles.interestsContainer}>
            {INTERESTS.map(interest => {
              const isSelected = selectedInterests.includes(interest);
              const isDisabled = !isSelected && selectedInterests.length >= 5;

              return (
                <Chip
                  key={interest}
                  mode="outlined"
                  selected={isSelected}
                  onPress={() => toggleInterest(interest)}
                  disabled={isDisabled}
                  style={[
                    styles.interestChip,
                    {borderColor: theme.colors.outline},
                    isSelected && {
                      backgroundColor: theme.colors.primary,
                      borderColor: theme.colors.primary,
                    },
                    isDisabled && styles.interestChipDisabled,
                  ]}
                  textStyle={isSelected ? {color: theme.colors.onPrimary} : undefined}>
                  {interest}
                </Chip>
              );
            })}
          </View>
        </View>

        <TablesFullNotice style={styles.fullNotice} />

        {/* Age attestation */}
        <Pressable
          onPress={() => setAgeAttested(!ageAttested)}
          style={styles.checkboxItem}
          accessibilityRole="checkbox"
          accessibilityLabel="I confirm I am 18 years of age or older"
          accessibilityState={{checked: ageAttested}}
          android_ripple={{color: theme.colors.outline}}>
          <View pointerEvents="none" style={styles.checkboxRow}>
            <Checkbox.Android status={ageAttested ? 'checked' : 'unchecked'} />
            <Text
              variant="bodyLarge"
              style={[styles.checkboxLabel, {color: theme.colors.onSurface}]}>
              I confirm I am 18 years of age or older
            </Text>
          </View>
        </Pressable>

        {/* Start Button */}
        <Button
          mode="contained"
          onPress={handleStartBrewing}
          disabled={!canProceed}
          style={styles.startButton}
          contentStyle={styles.ctaContent}>
          Start Brewing Connections
        </Button>

        {/* Helper Text */}
        {!canProceed && (
          <Text
            variant="bodySmall"
            style={[styles.helperText, {color: theme.colors.error}]}>
            Please select at least 2 interests and confirm your age to continue
          </Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fullNotice: {marginBottom: 12},
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
    position: 'relative',
  },
  loginButton: {
    position: 'absolute',
    top: 0,
    right: 0,
  },
  iconContainer: {
    width: 64,
    height: 64,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 16,
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {
    textAlign: 'center',
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontWeight: '600',
    marginBottom: 12,
  },
  usernameDisplay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    padding: 12,
  },
  username: {
    fontWeight: '600',
    flex: 1,
    textAlign: 'center',
  },
  usernameEdit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  usernameInput: {
    flex: 1,
  },
  regenerateButton: {
    marginTop: 8,
  },
  field: {
    marginBottom: 16,
  },
  segmented: {
    marginTop: 8,
  },
  bioInput: {
    marginTop: 8,
  },
  charCount: {
    textAlign: 'right',
    marginTop: 4,
  },
  interestsSubtitle: {
    marginBottom: 4,
  },
  interestsCount: {
    fontWeight: '600',
    marginBottom: 12,
  },
  interestsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  interestChip: {
    marginRight: 0,
    marginBottom: 0,
    minHeight: 48,
    justifyContent: 'center',
  },
  interestChipDisabled: {
    opacity: 0.4,
  },
  checkboxItem: {
    minHeight: 48,
    justifyContent: 'center',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkboxLabel: {
    flex: 1,
    flexShrink: 1,
    textAlign: 'left',
  },
  startButton: {
    marginTop: 8,
    borderRadius: 14,
    minHeight: 48,
  },
  ctaContent: {
    height: 48,
  },
  helperText: {
    textAlign: 'center',
    marginTop: 8,
  },
});
