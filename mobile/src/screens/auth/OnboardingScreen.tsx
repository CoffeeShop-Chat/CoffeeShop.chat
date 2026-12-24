import React, {useState, useEffect} from 'react';
import {Platform, View, StyleSheet, ScrollView} from 'react-native';
import {
  Button,
  Text,
  Surface,
} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import {useAppTheme} from '@/theme/cafeQuotidien';
import type {PublicJoinPolicy} from '@shared/schema';
import {joinApi} from '@services/joinApi';
import {welcomeNote} from '@utils/joinPolicy';
import {Eyebrow} from '@components/ui/Eyebrow';
import {useServer} from '@contexts/ServerContext';
import {serverHost, sourceLink} from '@utils/serverAddress';
import {useServerInfo} from '@/hooks/useServerInfo';
import {OPEN_SOURCE_LINE} from '@utils/serverCopy';

// Render these two iOS controls without relying on icon-font loading at launch.
function CoffeeIcon({color, size}: {color: string; size: number}) {
  return (
    <View testID="welcome-coffee-icon" accessible={false} style={[styles.icon, {transform: [{scale: size / 20}]}]}>
      <View style={[styles.cupHandle, {borderColor: color}]} />
      <View style={[styles.cup, {backgroundColor: color}]} />
      <View style={[styles.saucer, {backgroundColor: color}]} />
    </View>
  );
}

function LoginIcon({color, size}: {color: string; size: number}) {
  return (
    <View testID="welcome-login-icon" accessible={false} style={[styles.icon, {transform: [{scale: size / 20}]}]}>
      <View style={[styles.door, {borderColor: color}]} />
      <View style={[styles.arrow, {backgroundColor: color}]} />
      <View style={[styles.arrowhead, {borderColor: color}]} />
    </View>
  );
}

export function OnboardingScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const {server} = useServer();
  const publishesSource = !!sourceLink(useServerInfo());
  const [error, _setError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);

  useEffect(() => {
    let cancelled = false;
    joinApi.policyCached().then(p => {
      if (!cancelled) {
        setPolicy(p);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The welcome screen signals the server's joining rule (eyebrow + one-line note).
  // An "open" rule is handled by InviteScreen, which skips itself.
  const handleStartBrewing = () => {
    navigation.navigate('Invite' as never);
  };

  const joinNote = policy ? welcomeNote(policy) : null;

  return (
    <ScrollView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      contentContainerStyle={styles.contentContainer}>
      <Surface
        style={[styles.surface, {backgroundColor: theme.colors.surface}]}
        elevation={1}>
        {/* Header */}
        <View style={styles.header}>
          {policy?.rule === 'code' && <Eyebrow style={styles.inviteEyebrow}>invite only</Eyebrow>}
          <Text variant="headlineMedium" style={[styles.title, {color: theme.colors.primary}]}>
            CoffeeShop.Chat
          </Text>
          <Text
            variant="bodyLarge"
            style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            Connect with people nearby based on shared interests
          </Text>
        </View>

        {/* Error Message */}
        {error && (
          <Surface style={[styles.errorBox, {backgroundColor: theme.colors.errorContainer}]}>
            <Text style={{color: theme.colors.error}}>{error}</Text>
          </Surface>
        )}

        {/* Authentication Options */}
        <View style={styles.authOptions}>
          {/* Quick Start - Anonymous */}
          <View style={styles.section}>
            <Text variant="titleMedium" style={styles.sectionTitle}>
              Quick Start
            </Text>
            <Button
              mode="contained"
              onPress={handleStartBrewing}
              style={styles.ctaButton}
              contentStyle={styles.ctaContent}
              icon={Platform.OS === 'ios' ? CoffeeIcon : 'coffee'}>
              Start Brewing Connections
            </Button>
            <Text
              variant="bodySmall"
              style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
              Create an anonymous account and start chatting
            </Text>
            {!!joinNote && (
              <Text
                variant="bodySmall"
                style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
                {joinNote}
              </Text>
            )}
          </View>

            {/* Divider */}
            <View style={styles.divider}>
              <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
              <Text style={[styles.dividerText, {color: theme.colors.onSurfaceVariant}]}>OR</Text>
              <View style={[styles.dividerLine, {backgroundColor: theme.colors.outline}]} />
            </View>

          {/* Email & Password */}
          <View style={styles.section}>
            <Text variant="titleMedium" style={styles.sectionTitle}>
              Have an Account?
            </Text>
            <Button
              mode="outlined"
              onPress={() => navigation.navigate('Login' as never)}
              style={styles.button}
              icon={Platform.OS === 'ios' ? LoginIcon : 'login'}>
              Log In
            </Button>
            <Button
              mode="text"
              textColor={theme.colors.cremaText}
              onPress={() => navigation.navigate('MagicLink' as never)}
              style={styles.textButton}>
              Send Magic Link
            </Button>
          </View>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text
            variant="bodySmall"
            style={[styles.footerText, {color: theme.colors.onSurfaceVariant}]}>
            By continuing, you agree to our Terms of Service and Privacy Policy
          </Text>
        </View>
      </Surface>

      {/* One line under the card: which server this is, and the way to another one. */}
      <View style={styles.serverLine}>
        <Eyebrow style={{color: theme.colors.onSurfaceVariant}}>{`server · ${serverHost(server)}`}</Eyebrow>
        <Button
          mode="text"
          compact
          textColor={theme.colors.cremaText}
          onPress={() => navigation.navigate('ChooseServer' as never)}
          testID="button-change-server">
          Use a different server
        </Button>
        {publishesSource && (
          <Text
            variant="labelSmall"
            style={[styles.openSource, {color: theme.colors.onSurfaceVariant}]}>
            {OPEN_SOURCE_LINE}
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  icon: {width: 20, height: 20},
  cup: {
    position: 'absolute', left: 2, top: 3, width: 13, height: 12,
    borderBottomLeftRadius: 4, borderBottomRightRadius: 4,
  },
  cupHandle: {
    position: 'absolute', right: 1, top: 3, width: 8, height: 8,
    borderWidth: 2, borderRadius: 3,
  },
  saucer: {
    position: 'absolute', left: 1, bottom: 2, width: 15, height: 2, borderRadius: 1,
  },
  door: {
    position: 'absolute', right: 1, top: 1, width: 10, height: 18,
    borderWidth: 2, borderLeftWidth: 0, borderRadius: 2,
  },
  arrow: {position: 'absolute', left: 1, top: 9, width: 11, height: 2},
  arrowhead: {
    position: 'absolute', top: 6, left: 5, width: 8, height: 8,
    borderTopWidth: 2, borderRightWidth: 2, transform: [{rotate: '45deg'}],
  },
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
    borderRadius: 18,
  },
  header: {
    alignItems: 'center',
    marginBottom: 32,
  },
  inviteEyebrow: {
    textAlign: 'center',
    marginBottom: 4,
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
  authOptions: {
    gap: 24,
  },
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontWeight: '600',
    marginBottom: 4,
  },
  button: {
    borderRadius: 14,
  },
  ctaButton: {
    borderRadius: 14,
    minHeight: 48,
  },
  ctaContent: {
    height: 48,
  },
  textButton: {
    marginTop: -8,
  },
  hint: {
    textAlign: 'center',
    marginTop: -4,
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 8,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    marginHorizontal: 16,
    fontSize: 12,
  },
  footer: {
    marginTop: 32,
    alignItems: 'center',
  },
  footerText: {
    textAlign: 'center',
  },
  serverLine: {
    alignItems: 'center',
    marginTop: 16,
    gap: 2,
  },
  openSource: {
    marginTop: 8,
    fontSize: 10.5,
    letterSpacing: 1.2,
  },
});

export default OnboardingScreen;
