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
import {useUser} from '@contexts/UserContext';
import {useAppTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';
import {errorText} from '@utils/apiError';

export function LoginScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const {setUser} = useUser();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Validation
  const emailError = email && !email.includes('@');

  const canSubmit = email && password && !emailError && !loading;

  const handleLogin = async () => {
    if (!canSubmit) return;

    setLoading(true);
    setError(null);

    try {
      const response = await apiClient.post<{user: any}>('/api/auth/login', {
        email,
        password,
      });

      setUser(response.user);
      // Navigation will automatically redirect to main app
    } catch (err) {
      setError(errorText(err, 'Login failed. Please check your credentials.'));
      setLoading(false);
    }
  };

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
              Welcome Back
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              Log in to continue connecting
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
                autoComplete="password"
                disabled={loading}
                left={<TextInput.Icon icon="lock" />}
                right={
                  <TextInput.Icon
                    icon={showPassword ? 'eye-off' : 'eye'}
                    onPress={() => setShowPassword(!showPassword)}
                  />
                }
                onSubmitEditing={handleLogin}
              />
            </View>

            {/* Submit Button */}
            <Button
              mode="contained"
              onPress={handleLogin}
              disabled={!canSubmit}
              loading={loading}
              style={styles.button}>
              Log In
            </Button>

            {/* Forgot Password / Magic Link */}
            <Button
              mode="text"
              onPress={() => navigation.navigate('ForgotPassword' as never)}
              disabled={loading}
              style={styles.textButton}>
              Forgot password?
            </Button>
            <Button
              mode="text"
              onPress={() => navigation.navigate('MagicLink' as never)}
              disabled={loading}
              style={styles.textButton}>
              Send Magic Link
            </Button>
          </View>

          {/* Divider */}
          <View style={styles.divider}>
            <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
            <Text style={[styles.dividerText, {color: theme.colors.onSurfaceVariant}]}>OR</Text>
            <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
          </View>

          {/* Alternative Actions */}
          <View style={styles.alternatives}>
            <Button
              mode="outlined"
              onPress={() => navigation.navigate('Invite' as never)}
              disabled={loading}
              style={styles.button}>
              Create New Account
            </Button>

            <Button
              mode="text"
              onPress={() => navigation.goBack()}
              disabled={loading}
              style={styles.textButton}>
              Back to Options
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
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 24,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    marginHorizontal: 16,
    fontSize: 12,
  },
  alternatives: {
    gap: 8,
  },
});

export default LoginScreen;
