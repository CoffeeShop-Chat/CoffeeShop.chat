import React, {useEffect, useState} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView} from 'react-native';
import {Text, TextInput, Button, Checkbox, Surface, ActivityIndicator} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {inviteApi, InviteRequestRateLimitError} from '@services/inviteApi';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import type {PublicJoinPolicy} from '@shared/schema';
import {joinApi, JoinCheckRateLimitError} from '@services/joinApi';
import {getDevicePosition, DeviceLocationError} from '@services/deviceLocation';
import {
  JOIN_UNAVAILABLE_MESSAGE,
  joinIntro,
  joinTitle,
  locationProblemMessage,
  nearbyHelp,
  tooFarMessage,
  usesCode,
  usesLocation,
} from '@utils/joinPolicy';
import {KEYBOARD_BEHAVIOR} from '@utils/keyboardBehavior';

/**
 * Join gate, first screen of the signup flow (mirrors the web JoinGate). Renders
 * by the server's joining rule: a code entry, an "I'm here" location check, or
 * both. When the rule is "open" it replaces itself with Landing. When the rule
 * cannot be read (joinApi.policyCached() resolves null) it says so and offers
 * another try; it never guesses a rule. The server decides at account creation.
 */
export function InviteScreen() {
  const navigation = useNavigation();
  const theme = useAppTheme();
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);
  // The rule could not be read (no connection, the server restarting).
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // "I'm here" state
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [nearbyMessage, setNearbyMessage] = useState('');

  // Code-entry state
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [validating, setValidating] = useState(false);

  // Request-an-invitation state
  const [requesting, setRequesting] = useState(false);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [ageAttested, setAgeAttested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestRateLimited, setRequestRateLimited] = useState(false);
  const [requestDone, setRequestDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setUnavailable(false);
    joinApi.policyCached().then(p => {
      if (cancelled) {
        return;
      }
      if (!p) {
        setUnavailable(true);
      } else if (p.rule === 'open') {
        // Open sign-up -> this screen has no job; replace so back doesn't return here.
        // @ts-ignore - navigation types
        navigation.replace('Landing', {});
      } else {
        setPolicy(p);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [navigation, attempt]);

  const checkLocation = async () => {
    if (!policy || checkingLocation) {
      return;
    }
    setNearbyMessage('');
    setCheckingLocation(true);
    try {
      // A fresh fix: proof of presence must not be a cached position.
      const position = await getDevicePosition({maximumAge: 0});
      const nearby = await joinApi.checkNearby(position.latitude, position.longitude);
      if (nearby) {
        // The position rides along to account creation as proof only — the
        // server never stores it and the profile location is chosen separately.
        // @ts-ignore - navigation types
        navigation.navigate('Landing', {joinLatitude: position.latitude, joinLongitude: position.longitude});
      } else {
        setNearbyMessage(tooFarMessage(policy));
      }
    } catch (error) {
      if (error instanceof DeviceLocationError) {
        setNearbyMessage(locationProblemMessage(error.problem, policy));
      } else if (error instanceof JoinCheckRateLimitError) {
        setNearbyMessage(locationProblemMessage('rate_limited', policy));
      } else {
        setNearbyMessage(locationProblemMessage('network', policy));
      }
    } finally {
      setCheckingLocation(false);
    }
  };

  const submitCode = async () => {
    // Guard: prevent duplicate submissions and ensure we have valid input.
    if (!code.trim() || validating) {
      return;
    }
    setCodeError('');
    setValidating(true);
    try {
      const valid = await inviteApi.validate(code.trim());
      if (valid) {
        // @ts-ignore - navigation types
        navigation.navigate('Landing', {inviteCode: code.trim()});
      } else {
        setCodeError('That invite code is not valid. Check it and try again.');
      }
    } catch {
      setCodeError('Could not check the code. Please try again.');
    } finally {
      setValidating(false);
    }
  };

  const submitRequest = async () => {
    // Guard: attestation payload coupled to checkbox state; prevents double-submit.
    if (!email.trim() || !ageAttested || submitting) {
      return;
    }
    setRequestError('');
    setRequestRateLimited(false);
    setSubmitting(true);
    try {
      await inviteApi.request({
        email: email.trim(),
        message: message.trim() || undefined,
        ageAttested: true,
      });
      setRequestDone(true);
    } catch (error: any) {
      if (error instanceof InviteRequestRateLimitError) {
        setRequestRateLimited(true);
        setRequestError('Too many requests from your connection. Please try again later.');
      } else if (String(error?.message ?? '').startsWith('400')) {
        setRequestError('Please enter a valid email address and confirm you are 18 or older.');
      } else {
        setRequestError('Could not submit the request. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (unavailable) {
    return (
      <View
        testID="join-unavailable"
        accessibilityLiveRegion="polite"
        style={[styles.loading, styles.unavailable, {backgroundColor: theme.colors.background}]}>
        <WarnCallout textColor={theme.colors.onSurface}>{JOIN_UNAVAILABLE_MESSAGE}</WarnCallout>
        <Button mode="outlined" testID="join-retry" style={styles.retry} onPress={() => setAttempt(n => n + 1)}>
          Try again
        </Button>
      </View>
    );
  }

  if (!policy) {
    return (
      <View style={[styles.loading, {backgroundColor: theme.colors.background}]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  const showNearby = usesLocation(policy.rule);
  const showCode = usesCode(policy.rule);

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          <Eyebrow>{showNearby ? 'join' : 'invite only'}</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            {joinTitle(policy)}
          </Text>
          <Text
            variant="bodyMedium"
            style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            {joinIntro(policy)}
          </Text>

          {showNearby && (
            <View style={styles.nearbyBox}>
              <Eyebrow style={styles.fieldLabel}>i'm here</Eyebrow>
              <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
                {nearbyHelp(policy)}
              </Text>
              {!!nearbyMessage && (
                <View style={styles.nearbyCallout}>
                  <WarnCallout icon="map-marker-off" testID="callout-nearby">
                    {nearbyMessage}
                  </WarnCallout>
                </View>
              )}
              <Button
                mode="contained"
                icon="map-marker"
                onPress={checkLocation}
                disabled={checkingLocation || validating}
                loading={checkingLocation}
                style={styles.ctaButton}
                contentStyle={styles.ctaContent}
                testID="button-check-location">
                {nearbyMessage ? 'Check again' : 'Check my location'}
              </Button>
            </View>
          )}

          {showNearby && showCode && (
            <View style={styles.divider}>
              <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
              <Text style={[styles.dividerText, {color: theme.colors.onSurfaceVariant}]}>OR</Text>
              <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
            </View>
          )}

          {showCode && (
            <>
            <Eyebrow style={styles.fieldLabel}>code</Eyebrow>
            <TextInput
              mode="flat"
              value={code}
              onChangeText={setCode}
              placeholder="ABCD-1234"
              autoCapitalize="characters"
              autoCorrect={false}
              style={[styles.codeInput, {backgroundColor: 'transparent'}]}
              underlineColor={theme.colors.outline}
              activeUnderlineColor={theme.colors.primary}
              testID="input-invite-code"
            />
            {!!codeError && (
              <Text style={[styles.inlineError, {color: theme.colors.error}]} testID="text-invite-code-error">
                ✕ {codeError}
              </Text>
            )}
            <Button
              mode={showNearby ? 'outlined' : 'contained'}
              onPress={submitCode}
              disabled={!code.trim() || validating || checkingLocation}
              loading={validating}
              style={styles.ctaButton}
              contentStyle={styles.ctaContent}
              testID="button-validate-code">
              Continue
            </Button>

            {requestDone ? (
              <Text
                variant="bodyMedium"
                style={[styles.confirmation, {color: theme.colors.onSurfaceVariant}]}
                testID="text-request-confirmation">
                Thanks — if your request is approved you'll receive an invitation by email.
              </Text>
            ) : requesting ? (
              <View style={styles.requestBox}>
                <Text variant="titleSmall" style={styles.requestTitle}>
                  Request an invitation
                </Text>
                <Eyebrow style={styles.fieldLabel}>email</Eyebrow>
                <TextInput
                  mode="flat"
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.field, {backgroundColor: 'transparent'}]}
                  underlineColor={theme.colors.outline}
                  activeUnderlineColor={theme.colors.primary}
                  testID="input-request-email"
                />
                <Eyebrow style={styles.fieldLabel}>message (optional)</Eyebrow>
                <TextInput
                  mode="flat"
                  value={message}
                  onChangeText={t => setMessage(t.slice(0, 500))}
                  placeholder="How did you hear about us? (optional)"
                  multiline
                  numberOfLines={2}
                  style={[styles.field, {backgroundColor: 'transparent'}]}
                  underlineColor={theme.colors.outline}
                  activeUnderlineColor={theme.colors.primary}
                  testID="input-request-message"
                />
                <View style={styles.checkboxRow}>
                  <Checkbox.Android
                    status={ageAttested ? 'checked' : 'unchecked'}
                    onPress={() => setAgeAttested(v => !v)}
                    testID="checkbox-request-age"
                  />
                  <Text variant="bodyMedium" style={styles.checkboxLabel}>
                    I confirm I am 18 or older.
                  </Text>
                </View>
                {!!requestError && !requestRateLimited && (
                  <Text style={[styles.inlineError, {color: theme.colors.error}]} testID="text-request-error">
                    ✕ {requestError}
                  </Text>
                )}
                {requestRateLimited && (
                  <WarnCallout testID="warn-request-rate-limit">{requestError}</WarnCallout>
                )}
                <Button
                  mode="contained-tonal"
                  theme={{
                    colors: {
                      secondaryContainer: theme.colors.primaryContainer,
                      onSecondaryContainer: theme.colors.onPrimaryContainer,
                    },
                  }}
                  onPress={submitRequest}
                  disabled={!email.trim() || !ageAttested || submitting}
                  loading={submitting}
                  style={styles.ctaButton}
                  contentStyle={styles.ctaContent}
                  testID="button-submit-request">
                  Send request
                </Button>
              </View>
            ) : (
              <Button
                mode="text"
                textColor={theme.colors.cremaText}
                onPress={() => setRequesting(true)}
                style={styles.requestLink}
                testID="button-show-request-form">
                Don't have a code? Request an invitation
              </Button>
            )}
            </>
          )}
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  loading: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  unavailable: {paddingHorizontal: 24},
  retry: {marginTop: 16},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20},
  fieldLabel: {marginBottom: 6},
  codeInput: {textAlign: 'center', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace'},
  ctaButton: {marginTop: 12, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
  inlineError: {marginTop: 6, marginBottom: 4},
  confirmation: {marginTop: 20},
  requestBox: {marginTop: 20},
  requestTitle: {marginBottom: 10},
  field: {marginBottom: 10},
  checkboxRow: {flexDirection: 'row', alignItems: 'center'},
  checkboxLabel: {flexShrink: 1},
  requestLink: {marginTop: 14},
  nearbyBox: {marginBottom: 4},
  nearbyCallout: {marginTop: 12},
  divider: {flexDirection: 'row', alignItems: 'center', marginVertical: 20},
  dividerLine: {flex: 1, height: 1},
  dividerText: {marginHorizontal: 12, fontSize: 12},
});
