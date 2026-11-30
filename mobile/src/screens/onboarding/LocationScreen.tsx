import React, {useState} from 'react';
import {View, StyleSheet, ScrollView, Alert} from 'react-native';
import {Button, Text, Surface} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {authApi, type AnonymousSignupData} from '@services/authApi';
import LocationSelector, {type LocationData} from '@components/LocationSelector';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';

type LocationRouteParams = {Location: {userData?: AnonymousSignupData}};

/**
 * Final signup step (mirrors web's location step): choose GPS / a city /
 * anywhere, then create the account. LocationSelector owns the runtime
 * permission + GPS plumbing; "anywhere" (type 'none') sends no coordinates.
 */
export function LocationScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const route = useRoute<RouteProp<LocationRouteParams, 'Location'>>();
  const {setUser} = useUser();
  const userData = route.params?.userData;

  const [location, setLocation] = useState<LocationData | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async () => {
    if (!userData || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      const loc = location && location.type !== 'none' ? location : undefined;
      const user = await authApi.createAnonymousUser({
        ...userData,
        latitude: loc?.latitude,
        longitude: loc?.longitude,
        country: loc?.country,
        city: loc?.city,
      });
      setUser(user);
      // No manual navigation — AppNavigator re-renders on user state.
    } catch (error: any) {
      const message: string = error?.message || 'Failed to create your account';
      if (message.includes('409') || message.toLowerCase().includes('already taken')) {
        Alert.alert(
          'Username taken',
          'That username was just taken — go back and generate a new one.',
          [{text: 'OK', onPress: () => navigation.navigate('Landing' as never)}],
        );
      } else if (message.includes('403') && message.toLowerCase().includes('invite code')) {
        // Single-use codes can be claimed/revoked between validation and signup.
        Alert.alert(
          'Invite code no longer valid',
          'That invite code has already been used or revoked. Please enter a different code.',
          [{text: 'OK', onPress: () => navigation.navigate('Invite' as never)}],
        );
      } else {
        Alert.alert('Error', message);
      }
      setSubmitting(false);
    }
  };

  if (!userData) {
    // Only reachable from Terms with userData; recover defensively.
    navigation.goBack();
    return null;
  }

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          <Eyebrow>step 04 / 04</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            How close do you want strangers?
          </Text>
          <Text variant="bodyMedium" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            Your location powers nearby discovery. Use GPS, pick a city, or stay
            anywhere on earth — you can change this later in your profile.
          </Text>

          <LocationSelector value={location} onChange={setLocation} />

          <Button
            mode="contained"
            onPress={handleCreate}
            loading={submitting}
            disabled={submitting}
            style={styles.ctaButton}
            contentStyle={styles.ctaContent}
            testID="button-create-account">
            Start brewing
          </Button>
        </Surface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20},
  ctaButton: {marginTop: 20, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
});
