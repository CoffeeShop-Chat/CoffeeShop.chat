import React, {useState} from 'react';
import {View, StyleSheet, ScrollView, KeyboardAvoidingView, Platform} from 'react-native';
import {
  Button,
  Text,
  TextInput,
  Surface,
  ActivityIndicator,
  HelperText,
} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {useAppTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';

export function RegisterScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const {setUser} = useUser();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Validation
  const emailError = email && !email.includes('@');
  const passwordError = password && password.length < 8;
  const confirmPasswordError = confirmPassword && password !== confirmPassword;

  const canSubmit =
    email &&
    password &&
    confirmPassword &&
    !emailError &&
    !passwordError &&
    !confirmPasswordError &&
    !loading;

  const handleRegister = async () => {
    if (!canSubmit) return;

    setLoading(true);
    setError(null);

    try {
      const response = await apiClient.post<{user: any}>('/api/register', {
        email,
        password,
      });

      setUser(response.user);
      setSuccess(true);

      // Show success message briefly, then navigate
      setTimeout(() => {
        // User will be redirected automatically by AppNavigator
      }, 2000);
    } catch (err: any) {
      setError(err.message || 'Registration failed. Please try again.');
      setLoading(false);
    }
  };

  if (success) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          <View style={styles.successContainer}>
            <Text variant="headlineSmall" style={{color: theme.colors.primary}}>
              Account Created! ✓
            </Text>
            <Text
              variant="bodyLarge"
              style={[styles.successText, {color: theme.colors.onSurfaceVariant}]}>
              Please check your email to verify your account.
            </Text>
            <ActivityIndicator size="small" style={{marginTop: 16}} />
            <Text
              variant="bodySmall"
              style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
              Redirecting...
            </Text>
          </View>
        </Surface>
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
              Create Account
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              Sign up to start connecting with people nearby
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
              />
              <HelperText type="error" visible={!!emailError}>
                Please enter a valid email address
              </HelperText>
            </View>

            {/* Password */}
            <View>
              <TextInput
                label="Password"
                value={password}
                onChangeText={setPassword}
                mode="outlined"
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoComplete="password-new"
                disabled={loading}
                error={!!passwordError}
                left={<TextInput.Icon icon="lock" />}
                right={
                  <TextInput.Icon
                    icon={showPassword ? 'eye-off' : 'eye'}
                    onPress={() => setShowPassword(!showPassword)}
                  />
                }
              />
              <HelperText type="error" visible={!!passwordError}>
                Password must be at least 8 characters
              </HelperText>
            </View>

            {/* Confirm Password */}
            <View>
              <TextInput
                label="Confirm Password"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                mode="outlined"
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoComplete="password-new"
                disabled={loading}
                error={!!confirmPasswordError}
                left={<TextInput.Icon icon="lock-check" />}
              />
              <HelperText type="error" visible={!!confirmPasswordError}>
                Passwords do not match
              </HelperText>
            </View>

            {/* Submit Button */}
            <Button
              mode="contained"
              onPress={handleRegister}
              disabled={!canSubmit}
              loading={loading}
              style={styles.button}>
              Create Account
            </Button>

            {/* Back to Login */}
            <Button
              mode="text"
              onPress={() => navigation.goBack()}
              disabled={loading}
              style={styles.textButton}>
              Already have an account? Log In
            </Button>
          </View>

          {/* Footer Info */}
          <View style={styles.footer}>
            <Text
              variant="bodySmall"
              style={[styles.footerText, {color: theme.colors.onSurfaceVariant}]}>
              By creating an account, you agree to our Terms of Service and
              Privacy Policy
            </Text>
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
  footer: {
    marginTop: 24,
    alignItems: 'center',
  },
  footerText: {
    textAlign: 'center',
  },
  successContainer: {
    alignItems: 'center',
    padding: 32,
    gap: 16,
  },
  successText: {
    textAlign: 'center',
  },
  hint: {
    marginTop: 8,
  },
});

export default RegisterScreen;
