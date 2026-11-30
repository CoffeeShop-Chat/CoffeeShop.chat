import React, {useState, useEffect} from 'react';
import {View, StyleSheet, ScrollView, Linking, Pressable} from 'react-native';
import {Button, Text, Checkbox, Surface, ActivityIndicator} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {AnonymousSignupData} from '@services/authApi';
import Markdown from 'react-native-markdown-display';
import {fetchTos} from '@services/tosApi';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';

type TermsRouteParams = {Terms: {userData?: AnonymousSignupData}};

export function TermsOfServiceScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<TermsRouteParams, 'Terms'>>();
  const theme = useAppTheme();
  const [accepted, setAccepted] = useState(false);
  const [tosContent, setTosContent] = useState<string | null>(null);
  const [tosLoading, setTosLoading] = useState(true);
  const userData = route.params?.userData;

  useEffect(() => {
    let cancelled = false;
    fetchTos()
      .then(md => {
        if (!cancelled) {
          setTosContent(md);
        }
      })
      .catch(() => {
        // Offline / server unreachable: fall back to the built-in summary —
        // signup must never hard-block on connectivity (spec §3).
        if (!cancelled) {
          setTosContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTosLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAccept = () => {
    if (!userData) {
      // Authenticated-no-interests path (pre-existing behavior): continue to profile setup.
      navigation.navigate('ProfileSetup' as never);
      return;
    }
    // Pre-auth signup: location is chosen next; account creation happens there
    // (mirrors web's invite → terms → location → create order).
    // @ts-ignore - navigation types
    navigation.navigate('Location', {userData});
  };

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <Surface
          style={[styles.surface, {backgroundColor: theme.colors.surface}]}
          elevation={1}>
          {/* Header */}
          <View style={styles.header}>
            <Eyebrow>step 03 / 04</Eyebrow>
            <Text variant="headlineMedium" style={styles.title}>
              Terms of Service
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
              Please review and accept our terms to continue
            </Text>
          </View>

          {/* Terms Content */}
          <Surface
            elevation={0}
            style={[
              styles.termsFrame,
              {backgroundColor: theme.colors.surfaceVariant},
            ]}>
            <ScrollView style={styles.termsScroll} nestedScrollEnabled>
              {tosLoading ? (
                <ActivityIndicator style={styles.tosLoader} color={theme.colors.primary} />
              ) : tosContent ? (
                <Markdown
                  style={{
                    // react-native-markdown-display's default text/link styles carry
                    // no color (falls back to RN's Android black default) — fine on
                    // the old hardcoded white card, unreadable on the dark theme's
                    // surfaceVariant card. Theme every leaf explicitly.
                    text: {color: theme.colors.onSurfaceVariant},
                    link: {color: theme.colors.cremaText, textDecorationLine: 'underline'},
                  }}
                  onLinkPress={url => {
                    Linking.openURL(
                      url.startsWith('/') ? `https://coffeeshop.chat${url}` : url,
                    );
                    return false; // we handled it — suppress the default handler
                  }}>
                  {tosContent}
                </Markdown>
              ) : (
                <>
                  <Text
                    variant="bodySmall"
                    style={[styles.summaryNotice, {color: theme.colors.warnText}]}>
                    Summary — couldn't load the full Terms. The complete, current
                    Terms are at coffeeshop.chat/terms.
                  </Text>
                  <Text variant="titleMedium" style={styles.sectionTitle}>
                    1. User Conduct
                  </Text>
                  <Text
                    variant="bodyMedium"
                    style={[styles.sectionText, {color: theme.colors.onSurfaceVariant}]}>
                    • Be respectful and courteous to all users{'\n'}
                    • No harassment, bullying, or hate speech{'\n'}
                    • No spam or unsolicited commercial content{'\n'}
                    • No impersonation or fake profiles
                  </Text>

                  <Text variant="titleMedium" style={styles.sectionTitle}>
                    2. Content Guidelines
                  </Text>
                  <Text
                    variant="bodyMedium"
                    style={[styles.sectionText, {color: theme.colors.onSurfaceVariant}]}>
                    • No explicit sexual content{'\n'}
                    • No violence or graphic content{'\n'}
                    • No illegal activities or content{'\n'}
                    • Respect intellectual property rights
                  </Text>

                  <Text variant="titleMedium" style={styles.sectionTitle}>
                    3. Privacy & Data
                  </Text>
                  <Text
                    variant="bodyMedium"
                    style={[styles.sectionText, {color: theme.colors.onSurfaceVariant}]}>
                    • We collect minimal data necessary for the service{'\n'}
                    • Your location is used only for discovery features{'\n'}
                    • Messages are stored securely{'\n'}
                    • We never sell your personal information
                  </Text>

                  <Text variant="titleMedium" style={styles.sectionTitle}>
                    4. Account Termination
                  </Text>
                  <Text
                    variant="bodyMedium"
                    style={[styles.sectionText, {color: theme.colors.onSurfaceVariant}]}>
                    • We reserve the right to suspend or terminate accounts that
                    violate these terms{'\n'}
                    • You can delete your account at any time from settings{'\n'}
                    • Deleted data is permanently removed within 30 days
                  </Text>

                  <Text variant="titleMedium" style={styles.sectionTitle}>
                    5. Safety & Reporting
                  </Text>
                  <Text
                    variant="bodyMedium"
                    style={[styles.sectionText, {color: theme.colors.onSurfaceVariant}]}>
                    • Report users who violate our terms{'\n'}
                    • Block users you don't wish to interact with{'\n'}
                    • We review all reports promptly{'\n'}
                    • Automated systems may scan message and post content for
                    safety; human moderators review content only when it is
                    reported or flagged{'\n'}
                    • Serious violations may be reported to authorities
                  </Text>

                  <Text variant="titleMedium" style={styles.sectionTitle}>
                    6. Changes to Terms
                  </Text>
                  <Text
                    variant="bodyMedium"
                    style={[styles.sectionText, {color: theme.colors.onSurfaceVariant}]}>
                    • We may update these terms periodically{'\n'}
                    • Significant changes will be notified to users{'\n'}
                    • Continued use constitutes acceptance of new terms
                  </Text>
                </>
              )}
            </ScrollView>
          </Surface>

          {/* Acceptance Checkbox */}
          <View style={styles.checkboxContainer}>
            <Pressable
              onPress={() => setAccepted(!accepted)}
              disabled={tosLoading}
              style={styles.checkboxItem}
              accessibilityRole="checkbox"
              accessibilityLabel="I have read and accept the Terms of Service and Privacy Policy"
              accessibilityState={{checked: accepted, disabled: tosLoading}}
              android_ripple={{color: theme.colors.outline}}>
              <View pointerEvents="none" style={styles.checkboxRow}>
                <Checkbox status={accepted ? 'checked' : 'unchecked'} disabled={tosLoading} />
                <Text
                  style={[
                    styles.checkboxLabel,
                    {
                      color: tosLoading
                        ? theme.colors.onSurfaceDisabled
                        : theme.colors.onSurface,
                    },
                  ]}>
                  I have read and accept the Terms of Service and Privacy Policy
                </Text>
              </View>
            </Pressable>
          </View>

          {/* Footer Links */}
          <Text variant="bodySmall" style={styles.footerLinks}>
            By continuing you confirm you are 18+ and accept our{' '}
            <Text
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL('https://coffeeshop.chat/terms')}>
              Terms
            </Text>
            ,{' '}
            <Text
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL('https://coffeeshop.chat/privacy')}>
              Privacy Policy
            </Text>
            , and{' '}
            <Text
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL('https://coffeeshop.chat/child-safety')}>
              Child Safety Policy
            </Text>
            .
          </Text>

          {/* Action Buttons */}
          <View style={styles.actions}>
            <Button
              mode="contained"
              onPress={handleAccept}
              disabled={!accepted || tosLoading}
              style={styles.ctaButton}
              contentStyle={styles.ctaContent}>
              Accept & Continue
            </Button>
            <Button
              mode="text"
              textColor={theme.colors.cremaText}
              onPress={() => navigation.goBack()}
              style={styles.textButton}>
              Decline & Go Back
            </Button>
          </View>
        </Surface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    padding: 16,
  },
  surface: {
    padding: 24,
    borderRadius: 18,
  },
  header: {
    marginBottom: 16,
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {},
  termsFrame: {
    marginVertical: 16,
    borderRadius: 18,
    overflow: 'hidden',
  },
  termsScroll: {
    maxHeight: 380,
    padding: 16,
  },
  sectionTitle: {
    fontWeight: '600',
    marginTop: 16,
    marginBottom: 8,
  },
  sectionText: {
    lineHeight: 24,
    marginBottom: 8,
  },
  checkboxContainer: {
    marginTop: 16,
  },
  checkboxItem: {
    minHeight: 48,
    justifyContent: 'center',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkboxLabel: {
    flex: 1,
    flexShrink: 1,
    fontSize: 14,
    textAlign: 'left',
  },
  actions: {
    gap: 8,
    marginTop: 16,
  },
  ctaButton: {
    borderRadius: 14,
    minHeight: 48,
  },
  ctaContent: {
    height: 48,
  },
  textButton: {
    marginTop: -4,
  },
  tosLoader: {
    marginVertical: 24,
  },
  summaryNotice: {
    marginBottom: 12,
    fontStyle: 'italic',
  },
  footerLinks: {
    marginTop: 8,
    marginBottom: 4,
    opacity: 0.85,
  },
});

export default TermsOfServiceScreen;
