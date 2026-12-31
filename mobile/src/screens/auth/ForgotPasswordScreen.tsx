import React, {useState} from 'react';
import {View, StyleSheet, ScrollView, KeyboardAvoidingView, Platform} from 'react-native';
import {
  Button,
  Text,
  TextInput,
  Surface,
  HelperText,
} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {useAppTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';
import {errorText} from '@utils/apiError';

export function ForgotPasswordScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Validation
  const emailError = email && !email.includes('@');

  const canSubmit = email && !emailError && !loading;

  const handleSendResetLink = async () => {
    if (!canSubmit) return;

    setLoading(true);
    setError(null);

    try {
      await apiClient.post('/api/auth/password-reset', {
        email,
      });

      setSuccess(true);
    } catch (err) {
      setError(errorText(err, 'Failed to send reset link. Please try again.'));
      setLoading(false);
    }
  };

  if (success) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <ScrollView
          contentContainerStyle={styles.contentContainer}
          keyboardShouldPersistTaps="handled">
          <Surface
            style={[styles.surface, {backgroundColor: theme.colors.surface}]}
            elevation={1}>
            <View style={styles.header}>
              <Text variant="headlineMedium" style={styles.title}>
                Check Your Email
              </Text>
              <Text
                variant="bodyMedium"
                style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
                We've sent a password reset link to {email}
              </Text>
            </View>

            <Surface
              style={[styles.successBox, {backgroundColor: theme.colors.primaryContainer}]}>
              <Text style={{color: theme.colors.onPrimaryContainer}}>
                Click the link in the email to reset your password. The link will expire in 1 hour.
              </Text>
            </Surface>

            <View style={styles.actions}>
              <Button
                mode="outlined"
                onPress={() => {
                  setSuccess(false);
                  setEmail('');
                }}
                style={styles.button}>
                Send Another Link
              </Button>

              <Button
                mode="text"
                onPress={() => navigation.goBack()}
                style={styles.textButton}>
                Back to Login
              </Button>
            </View>
          </Surface>
        </ScrollView>
      </View>
    );
  }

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
          {/* Header */}
          <View style={styles.header}>
            <Text variant="headlineMedium" style={styles.title}>
              Forgot Password?
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              Enter your email and we'll send you a link to reset your password
            </Text>
          </View>

          {/* Error Message */}
          {error && (
            <Surface
              style={[styles.errorBox, {backgroundColor: theme.colors.errorContainer}]}>
              <Text style={{color: theme.colors.error}}>{error}</Text>
            </Surface>
          )}

          {/* Form */}
          <View style={styles.form}>
            {/* Email */}
            <View>
              <TextInput
                label="Email"
                value={email}
                onChangeText={setEmail}
                mode="outlined"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                disabled={loading}
                error={!!emailError}
                left={<TextInput.Icon icon="email" />}
                onSubmitEditing={handleSendResetLink}
              />
              <HelperText type="error" visible={!!emailError}>
                Please enter a valid email address
              </HelperText>
            </View>

            {/* Submit Button */}
            <Button
              mode="contained"
              onPress={handleSendResetLink}
              disabled={!canSubmit}
              loading={loading}
              style={styles.button}>
              Send Reset Link
            </Button>

            {/* Back to Login */}
            <Button
              mode="text"
              onPress={() => navigation.goBack()}
              disabled={loading}
              style={styles.textButton}>
              Back to Login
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
    justifyContent: 'center',
    padding: 16,
  },
  surface: {
    padding: 24,
    borderRadius: 12,
  },
  header: {
    marginBottom: 24,
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {},
  errorBox: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  successBox: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 24,
  },
  form: {
    gap: 12,
  },
  button: {
    borderRadius: 8,
    marginTop: 8,
  },
  textButton: {
    marginTop: 8,
  },
  actions: {
    gap: 8,
  },
});

export default ForgotPasswordScreen;
