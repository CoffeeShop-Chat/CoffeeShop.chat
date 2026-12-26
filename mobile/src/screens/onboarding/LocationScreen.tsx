import React, {useEffect, useRef, useState} from 'react';
import {View, StyleSheet, ScrollView, Alert} from 'react-native';
import {Button, Text, Surface} from 'react-native-paper';
import {useNavigation, useRoute, type ParamListBase, type RouteProp} from '@react-navigation/native';
import type {StackNavigationProp} from '@react-navigation/stack';
import {useUser} from '@contexts/UserContext';
import {authApi, type AnonymousSignupData} from '@services/authApi';
import LocationSelector, {type LocationData} from '@components/LocationSelector';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {joinApi} from '@services/joinApi';
import {isJoinRefused, joinRefusalAlert} from '@utils/joinPolicy';
import {DEFAULT_RETRY_SECONDS, locationChoiceLabel, refusalKind, type RefusalKind} from '@utils/signupHold';
import {SignupHoldPanel} from '@components/SignupHoldPanel';
import {TablesFullNotice} from '@components/TablesFullNotice';
import {HumanCheckError, useHumanCheck} from '@components/HumanCheck';
import {useAppActive} from '@/hooks/useAppActive';

type LocationRouteParams = {Location: {userData?: AnonymousSignupData}};

/**
 * The last sign-up was refused because every place is taken or the person's
 * network address is at its hourly limit. Their answers are still in this
 * screen's state, so a retry needs nothing chosen again.
 */
type SignupHold = {
  kind: RefusalKind;
  /** Attempts refused so far. */
  tries: number;
  secondsLeft: number;
  totalSeconds: number;
  /** A retry has been sent and not answered yet. */
  sending: boolean;
};

/**
 * Final signup step (mirrors web's location step): choose GPS / a city /
 * anywhere, then create the account. LocationSelector owns the runtime
 * permission + GPS plumbing; "anywhere" (type 'none') sends no coordinates.
 */
export function LocationScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation<StackNavigationProp<ParamListBase>>();
  const route = useRoute<RouteProp<LocationRouteParams, 'Location'>>();
  const {setUser} = useUser();
  const userData = route.params?.userData;

  const [location, setLocation] = useState<LocationData | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hold, setHold] = useState<SignupHold | null>(null);
  const appActive = useAppActive();
  const humanCheck = useHumanCheck();
  // One sign-up request at a time, whoever asks: the button, the countdown or "Try now".
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
  }, []);

  const handleCreate = async () => {
    if (!userData || inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setHold(current => (current ? {...current, sending: true} : current));
    try {
      const loc = location && location.type !== 'none' ? location : undefined;
      // A fresh token for every attempt: each works once, for five minutes.
      const turnstileToken = await humanCheck.getToken();
      const user = await authApi.createAnonymousUser(
        {
          ...userData,
          latitude: loc?.latitude,
          longitude: loc?.longitude,
          country: loc?.country,
          city: loc?.city,
        },
        turnstileToken,
      );
      inFlight.current = false;
      setUser(user);
      // No manual navigation — AppNavigator re-renders on user state.
    } catch (error: any) {
      inFlight.current = false;
      if (!mounted.current) {
        return;
      }
      // Full, or the network address at its limit: neither is the person's
      // fault and both pass. Keep their answers and show the hold panel.
      const kind = refusalKind(error);
      if (kind) {
        const wait = kind === 'full' ? error.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS : 0;
        setHold(previous => ({
          kind,
          tries: (previous?.tries ?? 0) + 1,
          secondsLeft: wait,
          totalSeconds: wait,
          sending: false,
        }));
        setSubmitting(false);
        return;
      }
      setHold(null);
      // The check did not finish. Their answers are kept; they can press again.
      if (error instanceof HumanCheckError) {
        if (error.reason !== 'cancelled') {
          Alert.alert("Couldn't check you're a person", error.message);
        }
        setSubmitting(false);
        return;
      }
      const message: string = error?.message || 'Failed to create your account';
      if (message.includes('409') || message.toLowerCase().includes('already taken')) {
        Alert.alert(
          'Username taken',
          'That username was just taken — go back and generate a new one.',
          [
            {
              text: 'OK',
              // Back to the existing Landing route. popTo REPLACES that route's params
              // (React Navigation 7, no merge), so hand the pass back explicitly —
              // otherwise the retry goes out with no code and no position.
              onPress: () =>
                navigation.popTo('Landing', {
                  inviteCode: userData.inviteCode,
                  joinLatitude: userData.joinLatitude,
                  joinLongitude: userData.joinLongitude,
                }),
            },
          ],
        );
      } else if (isJoinRefused(message)) {
        // The server re-checks the joining rule at creation. The same coordinates are
        // re-sent, so a refusal means the rule or venue changed, a code was claimed or
        // revoked, or the pass was lost — not that the position moved. Wording follows
        // the server's answer; recovery reloads the rule and restarts from the welcome
        // screen so no stale Landing/Terms/Location routes (holding the proof) remain.
        const {title, body} = joinRefusalAlert(message);
        Alert.alert(title, body, [
          {
            text: 'OK',
            onPress: () => {
              joinApi.clearPolicyCache();
              navigation.reset({index: 1, routes: [{name: 'Onboarding'}, {name: 'Invite'}]});
            },
          },
        ]);
      } else {
        Alert.alert('Error', message);
      }
      setSubmitting(false);
    }
  };

  // Count down to the next automatic try, only in the foreground: a
  // backgrounded app does not keep asking the server.
  const waitingForSeat = hold?.kind === 'full' && !hold.sending;
  useEffect(() => {
    if (!waitingForSeat || !appActive) {
      return;
    }
    const timer = setInterval(() => {
      setHold(current =>
        current && current.kind === 'full' && current.secondsLeft > 0
          ? {...current, secondsLeft: current.secondsLeft - 1}
          : current,
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [waitingForSeat, appActive]);

  const countdownOver = waitingForSeat && hold?.secondsLeft === 0;
  useEffect(() => {
    if (countdownOver && appActive) {
      handleCreate();
    }
    // Keyed on the moment the countdown ends (or the app returns at zero).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdownOver, appActive]);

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

          {hold ? (
            <SignupHoldPanel
              kind={hold.kind}
              tries={hold.tries}
              secondsLeft={hold.secondsLeft}
              totalSeconds={hold.totalSeconds}
              trying={hold.sending}
              choice={locationChoiceLabel(location)}
              onRetry={handleCreate}
              onHaveAccount={() => navigation.navigate('Login')}
            />
          ) : (
            <>
              <TablesFullNotice style={styles.notice} />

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
            </>
          )}
        </Surface>
      </ScrollView>
      {humanCheck.element}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20},
  notice: {marginBottom: 16},
  ctaButton: {marginTop: 20, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
});
