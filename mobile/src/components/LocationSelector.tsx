import React, {useRef, useState} from 'react';
import {View, StyleSheet, ScrollView, Alert, TouchableOpacity, Platform} from 'react-native';
import {
  Button,
  Text,
  RadioButton,
  List,
} from 'react-native-paper';
import Geolocation from 'react-native-geolocation-service';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {LOCATIONS, CITY_COORDINATES, COUNTRIES} from '@shared/schema';
import {request, PERMISSIONS, RESULTS} from 'react-native-permissions';
import {useAppTheme} from '../theme/cafeQuotidien';
import {WarnCallout} from './ui/WarnCallout';
import {FIX_OPTIONS} from '../services/deviceLocation';

export type LocationData = {
  type: 'gps' | 'city' | 'none';
  latitude?: number;
  longitude?: number;
  city?: string;
  country?: string;
};

interface LocationSelectorProps {
  value: LocationData | null;
  onChange: (location: LocationData) => void;
}

export function LocationSelector({value, onChange}: LocationSelectorProps) {
  const theme = useAppTheme();
  const [locationType, setLocationType] = useState<'gps' | 'city' | 'none'>(
    value?.type || 'city',
  );
  const [loadingGPS, setLoadingGPS] = useState(false);
  const [gpsUnavailable, setGpsUnavailable] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState<string | undefined>(
    value?.country,
  );
  const [selectedCity, setSelectedCity] = useState<string | undefined>(
    value?.city,
  );
  const [expandedCountry, setExpandedCountry] = useState<string | undefined>(
    value?.country,
  );
  // Collapse the country→city picker to a "City, Country ›" summary line once a
  // city is chosen; tapping the line re-opens the picker. Purely presentational —
  // selection semantics/callbacks are unchanged.
  const [pickerOpen, setPickerOpen] = useState(false);

  // A GPS fix can take up to 15s to land. If the user switches to City/None
  // while that fetch is in flight, the late fix must NOT overwrite their newer
  // choice. Tag the in-flight fetch with the mode it belongs to: set to 'gps'
  // when a fetch starts, invalidated to null by handleLocationTypeChange on any
  // switch away from 'gps'. The position callbacks no-op (still clearing
  // loadingGPS) whenever the tag no longer reads 'gps'.
  const activeFetchModeRef = useRef<'gps' | null>(null);

  // Radio-card selected treatment: primary border + primaryContainer fill.
  const cardBorder = (selected: boolean) => ({
    borderColor: selected ? theme.colors.primary : theme.colors.outline,
    backgroundColor: selected ? theme.colors.primaryContainer : 'transparent',
  });

  // Get cities for selected country
  const getCitiesForCountry = (country: string): readonly string[] => {
    return LOCATIONS[country as keyof typeof LOCATIONS] || [];
  };

  // Request GPS location
  const requestGPSLocation = async () => {
    // In-flight guard: a rapid radio re-tap, or a radio-select followed by a
    // button press while a fetch is already running, must never fire a second
    // concurrent permission/position request.
    if (loadingGPS) {
      return;
    }
    // Tag this fetch as belonging to GPS mode; a later switch away invalidates it.
    activeFetchModeRef.current = 'gps';
    setLoadingGPS(true);
    setGpsUnavailable(false);

    try {
      // Request location permission — each platform has its own. Asking iOS for
      // Android's can never be granted. An approximate iOS location ("Precise: Off")
      // is accepted here: a profile location is coarsened by the server anyway.
      const result = await request(
        Platform.OS === 'ios'
          ? PERMISSIONS.IOS.LOCATION_WHEN_IN_USE
          : PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION,
      );

      if (result !== RESULTS.GRANTED) {
        setGpsUnavailable(true);
        Alert.alert(
          'Permission Denied',
          'Location permission is required to use GPS. Please enable it in settings.',
        );
        setLoadingGPS(false);
        return;
      }

      // Get current position
      Geolocation.getCurrentPosition(
        position => {
          // User switched away from GPS mid-acquisition — discard this stale fix
          // (no onChange/setLocationType/Alert) but still clear the loading state.
          if (activeFetchModeRef.current !== 'gps') {
            setLoadingGPS(false);
            return;
          }
          // Only an affirmative OS signal is actionable. Older devices may
          // omit the flag entirely. Leave City and Anywhere selectable.
          if (position.mocked === true) {
            onChange({type: 'none'});
            setGpsUnavailable(true);
            setLoadingGPS(false);
            Alert.alert(
              'Simulated location',
              'Your device marked this location as simulated. Try a fresh reading, pick a city or choose Anywhere.',
            );
            return;
          }
          const {latitude, longitude} = position.coords;
          onChange({
            type: 'gps',
            latitude,
            longitude,
          });
          setLocationType('gps');
          setLoadingGPS(false);
          setGpsUnavailable(false);
          Alert.alert('Success', 'Location obtained from GPS');
        },
        error => {
          // Same guard: a late error for an abandoned GPS fetch must not surface
          // an alert or flip gpsUnavailable on the user's newer choice.
          if (activeFetchModeRef.current !== 'gps') {
            setLoadingGPS(false);
            return;
          }
          console.error('GPS error:', error);
          setGpsUnavailable(true);
          Alert.alert(
            'GPS Error',
            'Failed to get your location. Please try again or select a city manually.',
          );
          setLoadingGPS(false);
        },
        {...FIX_OPTIONS, maximumAge: 0},
      );
    } catch (error) {
      console.error('Location permission error:', error);
      Alert.alert('Error', 'Failed to request location permission');
      setLoadingGPS(false);
    }
  };

  // Mode switching must never leave the parent holding the PREVIOUS mode's
  // data (stale-selection bug): report {type:'none'} until the newly selected
  // mode has a complete value (GPS fix landed / city picked).
  const handleLocationTypeChange = (type: 'gps' | 'city' | 'none') => {
    setLocationType(type);
    if (type === 'gps') {
      // Selecting "Use GPS Location" fetches immediately — one tap, mirroring
      // the web app (no separate "Get GPS Location" press required). Report
      // {type:'none'} first so no stale prior-mode value lingers before a fix
      // lands; requestGPSLocation() replaces it with the {type:'gps',...} fix on
      // success, and a denial/error simply leaves it at none (the button below
      // becomes a retry). requestGPSLocation self-guards against a double-fetch.
      onChange({type: 'none'});
      requestGPSLocation();
      return;
    }
    // Switching to City/None invalidates any in-flight GPS fetch so a late fix
    // can't stomp this newer choice (see activeFetchModeRef above).
    activeFetchModeRef.current = null;
    if (type === 'city' && selectedCity && selectedCountry) {
      const coords = CITY_COORDINATES[selectedCity];
      onChange({
        type: 'city',
        city: selectedCity,
        country: selectedCountry,
        latitude: coords?.latitude,
        longitude: coords?.longitude,
      });
    } else {
      onChange({type: 'none'});
    }
  };

  // Handle country selection
  const handleCountrySelect = (country: string) => {
    setSelectedCountry(country);
    setExpandedCountry(expandedCountry === country ? undefined : country);
    setSelectedCity(undefined); // Reset city when country changes
  };

  // Handle city selection
  const handleCitySelect = (city: string, country: string) => {
    setSelectedCity(city);
    setSelectedCountry(country);
    setPickerOpen(false);
    const coords = CITY_COORDINATES[city];
    onChange({
      type: 'city',
      city,
      country,
      latitude: coords?.latitude,
      longitude: coords?.longitude,
    });
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <Text variant="titleMedium">Choose Your Location</Text>
      <Text
        variant="bodySmall"
        style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
        This helps you discover people nearby
      </Text>

      {/* Location Type Options */}
      <RadioButton.Group
        onValueChange={newValue => handleLocationTypeChange(newValue as any)}
        value={locationType}>
        {/* GPS Option */}
        <View style={styles.radioItem}>
          <View style={[styles.radioCard, cardBorder(locationType === 'gps')]}>
            <RadioButton.Item
              label="Use GPS Location"
              value="gps"
              position="leading"
              disabled={loadingGPS}
              style={styles.radioRow}
            />
          </View>
          {/* Retry / update affordance — NOT the required first step. Selecting
              the radio already fetches; this appears only while that fetch runs
              (loading feedback), once a fix exists ("Update GPS Location"), or
              after a denial/error to retry. */}
          {locationType === 'gps' &&
            (loadingGPS || gpsUnavailable || value?.type === 'gps') && (
              <Button
                testID="button-get-gps"
                mode="outlined"
                onPress={requestGPSLocation}
                loading={loadingGPS}
                disabled={loadingGPS}
                style={styles.gpsButton}
                icon="crosshairs-gps">
                {value?.type === 'gps'
                  ? 'Update GPS Location'
                  : gpsUnavailable
                    ? 'Retry GPS Location'
                    : 'Get GPS Location'}
              </Button>
            )}
          {locationType === 'gps' && gpsUnavailable && (
            <WarnCallout icon="map-marker-off" testID="location-denied-hint">
              Couldn't get your GPS location. You can pick a city below or
              continue with "anywhere" — change this anytime in your profile.
            </WarnCallout>
          )}
          {value?.type === 'gps' && value.latitude && value.longitude && (
            <View style={styles.coordsRow}>
              <Icon name="map-marker-outline" size={14} color={theme.colors.onSurfaceVariant} />
              <Text
                variant="bodySmall"
                style={[styles.coordsText, {color: theme.colors.onSurfaceVariant}]}>
                {value.latitude.toFixed(4)}, {value.longitude.toFixed(4)}
              </Text>
            </View>
          )}
        </View>

        {/* City Selector Option */}
        <View style={styles.radioItem}>
          <View style={[styles.radioCard, cardBorder(locationType === 'city')]}>
            <RadioButton.Item
              label="Select Country & City"
              value="city"
              position="leading"
              style={styles.radioRow}
            />
          </View>
          {locationType === 'city' && (
            <View style={styles.citySelector}>
              {selectedCity && selectedCountry && !pickerOpen ? (
                <TouchableOpacity
                  onPress={() => setPickerOpen(true)}
                  style={[styles.citySummary, {borderColor: theme.colors.outline}]}>
                  <Text
                    variant="bodyMedium"
                    style={[styles.summaryText, {color: theme.colors.cremaText}]}>
                    {selectedCity}, {selectedCountry} ›
                  </Text>
                </TouchableOpacity>
              ) : (
                <ScrollView
                  style={[styles.countryList, {borderColor: theme.colors.outline}]}
                  nestedScrollEnabled>
                  {COUNTRIES.map((country: string) => (
                    <View key={country}>
                      <List.Accordion
                        title={country}
                        titleStyle={styles.accordionTitle}
                        expanded={expandedCountry === country}
                        onPress={() => handleCountrySelect(country)}
                        style={[
                          styles.countryAccordion,
                          selectedCountry === country && {
                            backgroundColor: theme.colors.primaryContainer,
                          },
                        ]}>
                        {getCitiesForCountry(country).map((city: string) => (
                          <List.Item
                            key={city}
                            title={city}
                            onPress={() => handleCitySelect(city, country)}
                            style={[
                              styles.cityItem,
                              selectedCity === city && {
                                backgroundColor: theme.colors.primaryContainer,
                              },
                            ]}
                            right={
                              selectedCity === city
                                ? () => (
                                    <List.Icon
                                      color={theme.colors.cremaText}
                                      icon="check"
                                    />
                                  )
                                : undefined
                            }
                          />
                        ))}
                      </List.Accordion>
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>
          )}
        </View>

        {/* No Location Option */}
        <View style={[styles.radioCard, cardBorder(locationType === 'none')]}>
          <RadioButton.Item
            label="No Location (Browse All)"
            value="none"
            position="leading"
            style={styles.radioRow}
          />
        </View>
      </RadioButton.Group>

      {/* Info Box */}
      <View style={[styles.infoBox, {backgroundColor: theme.colors.surfaceVariant}]}>
        <Icon
          name="map-marker-outline"
          size={16}
          color={theme.colors.onSurfaceVariant}
          style={styles.infoIcon}
        />
        <Text variant="bodySmall" style={styles.infoText}>
          Your exact location is never shared. We only use it to show you
          people nearby and estimate distances.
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
  radioItem: {
    gap: 12,
  },
  radioCard: {
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  radioRow: {
    minHeight: 48,
  },
  gpsButton: {
    marginLeft: 48,
    marginRight: 16,
  },
  coordsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 48,
  },
  coordsText: {
    fontFamily: 'monospace',
  },
  citySelector: {
    marginLeft: 48,
    marginRight: 16,
    gap: 8,
  },
  citySummary: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: 48,
    justifyContent: 'center',
  },
  summaryText: {
    fontWeight: '600',
  },
  countryList: {
    maxHeight: 300,
    borderWidth: 1,
    borderRadius: 8,
  },
  countryAccordion: {
    paddingVertical: 0,
    minHeight: 48,
  },
  accordionTitle: {
    fontFamily: 'BricolageGrotesque_600SemiBold',
  },
  cityItem: {
    paddingLeft: 32,
    minHeight: 48,
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 8,
  },
  infoIcon: {
    marginTop: 2,
  },
  infoText: {
    flex: 1,
  },
});

export default LocationSelector;
