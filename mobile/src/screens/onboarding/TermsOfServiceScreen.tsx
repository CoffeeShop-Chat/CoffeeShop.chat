import React, {useState, useEffect} from 'react';
import {View, StyleSheet, ScrollView, Linking, Pressable, Text as RNText} from 'react-native';
import {Button, Text, Checkbox, Surface, ActivityIndicator} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {AnonymousSignupData} from '@services/authApi';
import Markdown, {MarkdownIt, type RenderRules} from 'react-native-markdown-display';
import {fetchTos} from '@services/tosApi';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {TablesFullNotice} from '@components/TablesFullNotice';
import {useServer} from '@contexts/ServerContext';
import {readablePolicyPath, serverHost} from '@utils/serverAddress';
import {TERMS_UNAVAILABLE_MESSAGE} from '@utils/serverCopy';

// The selected server supplies the document. Keep its punctuation literal
// and render only explicit Markdown links, without fetching remote images.
const termsParser = new MarkdownIt({html: false, linkify: false, typographer: false}).disable('image');

// A single line break inside a paragraph (Markdown's "soft break") is only a
// space: the Terms file has one about every 100 characters, and the website
// shows the paragraph flowing. The renderer's default draws each as a real new
// line, which broke sentences in the middle on a phone. A break the file asks
// for on purpose (two spaces or a backslash at the end of a line) is a "hard
// break" and still starts a new line.
const termsRules: RenderRules = {
  softbreak: node => <RNText key={node.key}> </RNText>,
};

type TermsRouteParams = {Terms: {userData?: AnonymousSignupData}};

export function TermsOfServiceScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<TermsRouteParams, 'Terms'>>();
  const theme = useAppTheme();
  const [accepted, setAccepted] = useState(false);
  const [tosContent, setTosContent] = useState<string | null>(null);
  const [tosLoading, setTosLoading] = useState(true);
  const [tosFailed, setTosFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const {server, isDefault} = useServer();
  const userData = route.params?.userData;

  useEffect(() => {
    let cancelled = false;
    setTosLoading(true);
    setTosFailed(false);
    fetchTos()
      .then(md => {
        if (!cancelled) {
          setTosContent(md);
        }
      })
      .catch(() => {
        // Offline / server unreachable. On the default server the built-in
        // summary stands in, so sign-up never hard-blocks on connectivity. That
        // summary is the default server's own, though: on any other server
        // sign-up stops until that server's Terms can be read (see `blocked`).
        if (!cancelled) {
          setTosContent(null);
          setTosFailed(true);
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
  }, [attempt]);

  // Nobody can accept Terms they were not shown.
  const blocked = tosFailed && !isDefault;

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

          <TablesFullNotice style={styles.fullNotice} />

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
                  markdownit={termsParser}
                  rules={termsRules}
                  style={{
                    // react-native-markdown-display's default text/link styles carry
                    // no color (falls back to RN's Android black default) — fine on
                    // the old hardcoded white card, unreadable on the dark theme's
                    // surfaceVariant card. Theme every leaf explicitly.
                    text: {color: theme.colors.onSurfaceVariant},
                    link: {color: theme.colors.cremaText, textDecorationLine: 'underline'},
                  }}
                  onLinkPress={url => {
                    if (/^\/(?!\/)/.test(url)) {
                      // The Terms link to the other policies as files (/PRIVACY.md);
                      // open the page that draws the policy instead.
                      Linking.openURL(`${server}${readablePolicyPath(url)}`);
                    } else if (/^(https?:\/\/|mailto:)/i.test(url)) {
                      Linking.openURL(url);
                    }
                    return false; // Suppress the renderer's default URL handler.
                  }}>
                  {tosContent}
                </Markdown>
              ) : blocked ? (
                <View>
                  <Text style={{color: theme.colors.error}} testID="text-terms-error">
                    ✕ {TERMS_UNAVAILABLE_MESSAGE}
                  </Text>
                  <Button
                    mode="outlined"
                    onPress={() => setAttempt(n => n + 1)}
                    style={styles.retryButton}
                    testID="button-retry-terms">
                    Try again
                  </Button>
                </View>
              ) : (
                <>
                  <Text
                    variant="bodySmall"
                    style={[styles.summaryNotice, {color: theme.colors.warnText}]}>
                    Summary — couldn't load the full Terms. The complete, current
                    Terms are at {serverHost(server)}/terms.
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
                    • Our own systems check text, including private messages,
                    for safety. The Privacy Policy explains when a person may
                    read your content{'\n'}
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
              disabled={tosLoading || blocked}
              style={styles.checkboxItem}
              accessibilityRole="checkbox"
              accessibilityLabel="I have read and accept the Terms of Service and Privacy Policy"
              accessibilityState={{checked: accepted, disabled: tosLoading || blocked}}
              android_ripple={{color: theme.colors.outline}}
              testID="checkbox-accept-terms">
              <View pointerEvents="none" style={styles.checkboxRow}>
                <Checkbox.Android status={accepted ? 'checked' : 'unchecked'} disabled={tosLoading || blocked} />
                <Text
                  style={[
                    styles.checkboxLabel,
                    {
                      color:
                        tosLoading || blocked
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
              onPress={() => Linking.openURL(`${server}/terms`)}>
              Terms
            </Text>
            ,{' '}
            <Text
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL(`${server}/privacy`)}>
              Privacy Policy
            </Text>
            , and{' '}
            <Text
              style={{color: theme.colors.cremaText}}
              onPress={() => Linking.openURL(`${server}/child-safety`)}>
              Child Safety Policy
            </Text>
            .
          </Text>

          {/* Action Buttons */}
          <View style={styles.actions}>
            <Button
              mode="contained"
              onPress={handleAccept}
              disabled={!accepted || tosLoading || blocked}
              style={styles.ctaButton}
              contentStyle={styles.ctaContent}
              testID="button-accept-terms">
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
  fullNotice: {marginBottom: 16},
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
  retryButton: {
    marginTop: 12,
    alignSelf: 'flex-start',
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
