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
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useAppTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';

export function MagicLinkScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Validation
  const emailError = email && !email.includes('@');
  const canSubmit = email && !emailError && !loading;

  const handleSendMagicLink = async () => {
    if (!canSubmit) return;

    setLoading(true);
    setError(null);

    try {
      await apiClient.post('/api/auth/magic-link', {email});
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || 'Failed to send magic link. Please try again.');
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
            <Icon name="email-outline" size={40} color={theme.colors.cremaText} />
            <Text variant="headlineSmall" style={{color: theme.colors.primary}}>
              Check Your Email
            </Text>
            <Text
              variant="bodyLarge"
              style={[styles.successText, {color: theme.colors.onSurfaceVariant}]}>
              We've sent a magic link to:
            </Text>
            <Text variant="titleMedium" style={{color: theme.colors.primary}}>
              {email}
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.instructionsText, {color: theme.colors.onSurfaceVariant}]}>
              Click the link in the email to log in instantly. The link will
              expire in 15 minutes.
            </Text>

            {/* Actions */}
            <View style={styles.successActions}>
              <Button
                mode="outlined"
                onPress={() => {
                  setSuccess(false);
                  setEmail('');
                  setLoading(false);
                }}
                style={styles.button}>
                Send to Different Email
              </Button>
              <Button
                mode="text"
                onPress={() => navigation.goBack()}
                style={styles.textButton}>
                Back to Options
              </Button>
            </View>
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
            <Icon name="link-variant" size={40} color={theme.colors.cremaText} />
            <Text variant="headlineMedium" style={styles.title}>
              Magic Link Login
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              Enter your email and we'll send you a secure login link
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
                label="Email Address"
                value={email}
                onChangeText={setEmail}
                mode="outlined"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                disabled={loading}
                error={!!emailError}
                left={<TextInput.Icon icon="email" />}
                onSubmitEditing={handleSendMagicLink}
              />
              <HelperText type="error" visible={!!emailError}>
                Please enter a valid email address
              </HelperText>
            </View>

            {/* Info Box */}
            <Surface
              style={[styles.infoBox, {backgroundColor: theme.colors.primaryContainer}]}>
              <Icon
                name="information-outline"
                size={16}
                color={theme.colors.onSurfaceVariant}
                style={styles.infoIcon}
              />
              <Text
                variant="bodySmall"
                style={[styles.infoText, {color: theme.colors.onPrimaryContainer}]}>
                No password needed! We'll send you a secure link that logs
                you in automatically.
              </Text>
            </Surface>

            {/* Submit Button */}
            <Button
              mode="contained"
              onPress={handleSendMagicLink}
              disabled={!canSubmit}
              loading={loading}
              style={styles.button}>
              Send Magic Link
            </Button>

            {/* Back Button */}
            <Button
              mode="text"
              onPress={() => navigation.goBack()}
              disabled={loading}
              style={styles.textButton}>
              Back to Options
            </Button>
          </View>

          {/* Footer */}
          <View style={styles.footer}>
            <Text
              variant="bodySmall"
              style={[styles.footerText, {color: theme.colors.onSurfaceVariant}]}>
              The link will expire in 15 minutes for security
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
    alignItems: 'center',
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    textAlign: 'center',
  },
  errorBox: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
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
  form: {
    gap: 16,
  },
  button: {
    borderRadius: 8,
  },
  textButton: {
    marginTop: -8,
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
  instructionsText: {
    textAlign: 'center',
    marginTop: 8,
  },
  successActions: {
    marginTop: 16,
    width: '100%',
    gap: 8,
  },
});

export default MagicLinkScreen;
