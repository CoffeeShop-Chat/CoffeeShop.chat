import React, {useState} from 'react';
import {View, StyleSheet, ScrollView, KeyboardAvoidingView, Platform} from 'react-native';
import {
  Button,
  Text,
  TextInput,
  Surface,
  HelperText,
} from 'react-native-paper';
import {useNavigation, useRoute} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {useAppTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';
import {errorText} from '@utils/apiError';
import {meetsPasswordRule, PASSWORD_RULE} from '@utils/passwordRules';

export function ResetPasswordScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const route = useRoute();
  const {setUser} = useUser();

  // Get token from route params
  const token = (route.params as any)?.token;

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Validation
  const passwordError = password && !meetsPasswordRule(password);
  const confirmPasswordError = confirmPassword && password !== confirmPassword;

  const canSubmit = password && confirmPassword && !passwordError && !confirmPasswordError && !loading;

  const handleResetPassword = async () => {
    if (!canSubmit || !token) return;

    setLoading(true);
    setError(null);

    try {
      const response = await apiClient.post<{message: string; user?: any}>(`/api/auth/password-reset/${token}`, {
        newPassword: password,
      });

      // If user is returned, log them in
      if (response.user) {
        setUser(response.user);
      } else {
        // Otherwise, redirect to login
        navigation.navigate('Login' as never);
      }
    } catch (err) {
      setError(errorText(err, 'Failed to reset password. The link may have expired.'));
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          <View style={styles.header}>
            <Text variant="headlineMedium" style={styles.title}>
              Invalid Link
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              This password reset link is invalid or has expired.
            </Text>
          </View>

          <Button
            mode="contained"
            onPress={() => navigation.navigate('Login' as never)}
            style={styles.button}>
            Back to Login
          </Button>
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
              Reset Password
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              Choose a new password for your account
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
            {/* New Password */}
            <View>
              <TextInput
                label="New Password"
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
                {PASSWORD_RULE}
              </HelperText>
            </View>

            {/* Confirm Password */}
            <View>
              <TextInput
                label="Confirm Password"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                mode="outlined"
                secureTextEntry={!showConfirmPassword}
                autoCapitalize="none"
                autoComplete="password-new"
                disabled={loading}
                error={!!confirmPasswordError}
                left={<TextInput.Icon icon="lock" />}
                right={
                  <TextInput.Icon
                    icon={showConfirmPassword ? 'eye-off' : 'eye'}
                    onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                  />
                }
                onSubmitEditing={handleResetPassword}
              />
              <HelperText type="error" visible={!!confirmPasswordError}>
                Passwords do not match
              </HelperText>
            </View>

            {/* Submit Button */}
            <Button
              mode="contained"
              onPress={handleResetPassword}
              disabled={!canSubmit}
              loading={loading}
              style={styles.button}>
              Reset Password
            </Button>

            {/* Back to Login */}
            <Button
              mode="text"
              onPress={() => navigation.navigate('Login' as never)}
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
});

export default ResetPasswordScreen;
