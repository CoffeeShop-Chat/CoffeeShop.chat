import React, {useState, useEffect} from 'react';
import {View, StyleSheet, ScrollView} from 'react-native';
import {
  Modal,
  Portal,
  Surface,
  Text,
  Button,
  TextInput,
  Chip,
  RadioButton,
  Divider,
} from 'react-native-paper';
import {INTERESTS} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';

export interface FilterOptions {
  maxDistance?: number;
  interests: string[];
  minAge?: number;
  maxAge?: number;
  gender?: string;
}

interface FilterSheetProps {
  visible: boolean;
  onDismiss: () => void;
  currentFilters: FilterOptions;
  onApplyFilters: (filters: FilterOptions) => void;
}

export function FilterSheet({
  visible,
  onDismiss,
  currentFilters,
  onApplyFilters,
}: FilterSheetProps) {
  const theme = useAppTheme();
  // Local state for filters
  const [maxDistance, setMaxDistance] = useState<string>(
    currentFilters.maxDistance?.toString() || '50',
  );
  const [selectedInterests, setSelectedInterests] = useState<string[]>(
    currentFilters.interests || [],
  );
  const [minAge, setMinAge] = useState<string>(
    currentFilters.minAge?.toString() || '',
  );
  const [maxAge, setMaxAge] = useState<string>(
    currentFilters.maxAge?.toString() || '',
  );
  const [gender, setGender] = useState<string>(currentFilters.gender || 'any');

  // Update local state when currentFilters change
  useEffect(() => {
    setMaxDistance(currentFilters.maxDistance?.toString() || '50');
    setSelectedInterests(currentFilters.interests || []);
    setMinAge(currentFilters.minAge?.toString() || '');
    setMaxAge(currentFilters.maxAge?.toString() || '');
    setGender(currentFilters.gender || 'any');
  }, [currentFilters, visible]);

  const handleToggleInterest = (interest: string) => {
    setSelectedInterests(prev =>
      prev.includes(interest)
        ? prev.filter(i => i !== interest)
        : [...prev, interest],
    );
  };

  const handleApply = () => {
    const filters: FilterOptions = {
      maxDistance: maxDistance ? parseInt(maxDistance, 10) : undefined,
      interests: selectedInterests,
      minAge: minAge ? parseInt(minAge, 10) : undefined,
      maxAge: maxAge ? parseInt(maxAge, 10) : undefined,
      gender: gender === 'any' ? undefined : gender,
    };
    onApplyFilters(filters);
    onDismiss();
  };

  const handleReset = () => {
    setMaxDistance('50');
    setSelectedInterests([]);
    setMinAge('');
    setMaxAge('');
    setGender('any');
  };

  // Validation
  const minAgeNum = minAge ? parseInt(minAge, 10) : undefined;
  const maxAgeNum = maxAge ? parseInt(maxAge, 10) : undefined;
  const ageRangeError =
    minAgeNum &&
    maxAgeNum &&
    (minAgeNum > maxAgeNum || minAgeNum < 13 || maxAgeNum > 120);

  const distanceNum = maxDistance ? parseInt(maxDistance, 10) : undefined;
  const distanceError =
    distanceNum && (distanceNum < 1 || distanceNum > 500);

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={styles.modalContainer}>
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={4}>
          {/* Drag handle */}
          <View
            style={[styles.dragHandle, {backgroundColor: theme.colors.onSurfaceVariant}]}
          />

          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitles}>
              <Eyebrow>refine</Eyebrow>
              <Text variant="headlineSmall" style={styles.title}>
                Filter Users
              </Text>
            </View>
            <Button onPress={handleReset} mode="text">
              Reset All
            </Button>
          </View>

          <Divider />

          <ScrollView style={styles.scrollView}>
            {/* Distance Filter */}
            <View style={styles.section}>
              <Text variant="titleMedium" style={styles.sectionTitle}>
                Maximum Distance
              </Text>
              <View style={styles.distanceInput}>
                <TextInput
                  label="Distance (km)"
                  value={maxDistance}
                  onChangeText={setMaxDistance}
                  mode="outlined"
                  keyboardType="number-pad"
                  error={!!distanceError}
                  style={[styles.textInput, {backgroundColor: theme.colors.surface}]}
                />
                <Text
                  variant="bodySmall"
                  style={[styles.helperText, {color: theme.colors.onSurfaceVariant}]}>
                  {distanceError
                    ? 'Enter a distance between 1-500 km'
                    : `Show users within ${maxDistance || 50} km`}
                </Text>
              </View>
            </View>

            <Divider style={styles.divider} />

            {/* Age Range Filter */}
            <View style={styles.section}>
              <Text variant="titleMedium" style={styles.sectionTitle}>
                Age Range
              </Text>
              <View style={styles.ageInputs}>
                <View style={styles.ageInputWrapper}>
                  <TextInput
                    label="Min Age"
                    value={minAge}
                    onChangeText={setMinAge}
                    mode="outlined"
                    keyboardType="number-pad"
                    placeholder="18"
                    error={!!ageRangeError}
                    style={[styles.ageInput, {backgroundColor: theme.colors.surface}]}
                  />
                </View>
                <Text variant="bodyLarge" style={styles.ageSeparator}>
                  to
                </Text>
                <View style={styles.ageInputWrapper}>
                  <TextInput
                    label="Max Age"
                    value={maxAge}
                    onChangeText={setMaxAge}
                    mode="outlined"
                    keyboardType="number-pad"
                    placeholder="65"
                    error={!!ageRangeError}
                    style={[styles.ageInput, {backgroundColor: theme.colors.surface}]}
                  />
                </View>
              </View>
              {ageRangeError && (
                <Text
                  variant="bodySmall"
                  style={[styles.errorText, {color: theme.colors.error}]}>
                  Please enter a valid age range (13-120)
                </Text>
              )}
            </View>

            <Divider style={styles.divider} />

            {/* Gender Filter */}
            <View style={styles.section}>
              <Text variant="titleMedium" style={styles.sectionTitle}>
                Gender
              </Text>
              <RadioButton.Group onValueChange={setGender} value={gender}>
                <View style={styles.radioOption}>
                  <RadioButton value="any" />
                  <Text variant="bodyLarge">Any</Text>
                </View>
                <View style={styles.radioOption}>
                  <RadioButton value="male" />
                  <Text variant="bodyLarge">Male</Text>
                </View>
                <View style={styles.radioOption}>
                  <RadioButton value="female" />
                  <Text variant="bodyLarge">Female</Text>
                </View>
                <View style={styles.radioOption}>
                  <RadioButton value="non-binary" />
                  <Text variant="bodyLarge">Non-binary</Text>
                </View>
              </RadioButton.Group>
            </View>

            <Divider style={styles.divider} />

            {/* Interests Filter */}
            <View style={styles.section}>
              <Text variant="titleMedium" style={styles.sectionTitle}>
                Interests
              </Text>
              <Text
                variant="bodySmall"
                style={[styles.sectionSubtitle, {color: theme.colors.onSurfaceVariant}]}>
                {selectedInterests.length > 0
                  ? `${selectedInterests.length} selected`
                  : 'Select interests to match'}
              </Text>
              <View style={styles.interestsContainer}>
                {INTERESTS.map(interest => (
                  <Chip
                    key={interest}
                    selected={selectedInterests.includes(interest)}
                    onPress={() => handleToggleInterest(interest)}
                    style={styles.interestChip}
                    mode="outlined">
                    {interest}
                  </Chip>
                ))}
              </View>
            </View>
          </ScrollView>

          <Divider />

          {/* Actions */}
          <View style={styles.actions}>
            <Button
              mode="outlined"
              onPress={onDismiss}
              style={styles.actionButton}>
              Cancel
            </Button>
            <Button
              mode="contained"
              onPress={handleApply}
              disabled={!!ageRangeError || !!distanceError}
              style={[styles.actionButton, styles.applyButton]}>
              Apply Filters
            </Button>
          </View>
        </Surface>
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    justifyContent: 'flex-end',
  },
  surface: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '90%',
  },
  dragHandle: {
    width: 44,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 2,
    opacity: 0.5,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    paddingBottom: 12,
  },
  headerTitles: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontWeight: 'bold',
  },
  scrollView: {
    maxHeight: 500,
  },
  section: {
    padding: 16,
    gap: 12,
  },
  sectionTitle: {
    fontWeight: '600',
  },
  sectionSubtitle: {
    marginTop: -8,
  },
  divider: {
    marginVertical: 8,
  },
  distanceInput: {
    gap: 4,
  },
  textInput: {},
  helperText: {
    marginTop: 4,
  },
  errorText: {
    marginTop: 4,
  },
  ageInputs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  ageInputWrapper: {
    flex: 1,
  },
  ageInput: {},
  ageSeparator: {
    paddingTop: 12,
  },
  radioOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  interestsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  interestChip: {
    marginRight: 0,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    padding: 16,
  },
  actionButton: {
    flex: 1,
    borderRadius: 8,
  },
  applyButton: {
    flex: 1.5,
  },
});

export default FilterSheet;
