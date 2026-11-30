import React, {useEffect, useState} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView} from 'react-native';
import {Text, TextInput, Button, Checkbox, Surface, ActivityIndicator} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {inviteApi, InviteRequestRateLimitError} from '@services/inviteApi';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';

/**
 * Closed-beta gate, first screen of the signup flow (mirrors the web InviteStep).
 * Fail-closed: shows the gate unless the server explicitly reports it off, in
 * which case it replaces itself with Landing so the flow matches an open beta.
 */
export function InviteScreen() {
  const navigation = useNavigation();
  const theme = useAppTheme();
  const [checkingGate, setCheckingGate] = useState(true);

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
    inviteApi.requiredCached().then(required => {
      if (cancelled) {
        return;
      }
      if (required) {
        setCheckingGate(false);
      } else {
        // Gate off -> this screen has no job; replace so back doesn't return here.
        // @ts-ignore - navigation types
        navigation.replace('Landing', {});
      }
    });
    return () => {
      cancelled = true;
    };
  }, [navigation]);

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

  if (checkingGate) {
    return (
      <View style={[styles.loading, {backgroundColor: theme.colors.background}]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          <Eyebrow>invite only</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            You're invited
          </Text>
          <Text
            variant="bodyMedium"
            style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </Text>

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
            mode="contained"
            onPress={submitCode}
            disabled={!code.trim() || validating}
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
                <Checkbox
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
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  loading: {flex: 1, alignItems: 'center', justifyContent: 'center'},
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
});
