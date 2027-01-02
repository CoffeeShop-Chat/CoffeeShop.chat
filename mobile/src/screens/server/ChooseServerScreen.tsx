import React, {useEffect, useState} from 'react';
import {View, StyleSheet, KeyboardAvoidingView, ScrollView} from 'react-native';
import {Text, TextInput, Button, Surface, Divider, Icon} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import {SettingsOption} from '@components/SettingsOption';
import {useServer} from '@contexts/ServerContext';
import {ALLOW_HTTP, fetchServerInfo, knownServers, type KnownServer} from '@services/serverStore';
import {normalizeServerAddress, serverHost} from '@utils/serverAddress';
import {
  addressProblemMessage,
  checkProblemMessage,
  ALREADY_HERE_MESSAGE,
  SECURE_ONLY_HINT,
  SHARE_LINK_HINT,
  TOO_NEW_MESSAGE,
} from '@utils/serverCopy';
import {KEYBOARD_BEHAVIOR} from '@utils/keyboardBehavior';

type ChooseServerParams = {ChooseServer: {address?: string; fromSettings?: boolean} | undefined};

/**
 * Choose a server: type an address (or arrive with one from a share link), have
 * it checked, and go on to the confirmation screen. Nothing here switches
 * server except a tap on a server this device has already used — those are
 * listed only when the screen is opened from Settings.
 */
export function ChooseServerScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<ChooseServerParams, 'ChooseServer'>>();
  const theme = useAppTheme();
  const {server, switchServer} = useServer();
  const linkedAddress = route.params?.address;
  const fromSettings = route.params?.fromSettings === true;

  const [address, setAddress] = useState(linkedAddress ?? '');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [tooNew, setTooNew] = useState(false);
  const [known, setKnown] = useState<KnownServer[]>([]);
  const [switching, setSwitching] = useState(false);

  // A share link opened while this screen is already showing replaces what was typed.
  useEffect(() => {
    if (linkedAddress) {
      setAddress(linkedAddress);
      setError('');
      setTooNew(false);
    }
  }, [linkedAddress]);

  useEffect(() => {
    if (!fromSettings) {
      return;
    }
    let cancelled = false;
    knownServers().then(list => {
      if (!cancelled) {
        setKnown(list.filter(s => s.url !== server));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fromSettings, server]);

  const check = async () => {
    if (checking || switching) {
      return;
    }
    setError('');
    setTooNew(false);
    const normalized = normalizeServerAddress(address, {allowHttp: ALLOW_HTTP});
    if (!normalized.ok) {
      setError(addressProblemMessage(normalized.problem));
      return;
    }
    if (normalized.url === server) {
      setError(ALREADY_HERE_MESSAGE);
      return;
    }
    setChecking(true);
    try {
      const result = await fetchServerInfo(normalized.url);
      if (result.outcome === 'ok' && result.url === server) {
        // e.g. www.coffeeshop.chat, which redirects to the server already in use.
        setError(ALREADY_HERE_MESSAGE);
      } else if (result.outcome === 'ok') {
        // Switching happens on the next screen, after the person has seen who runs the server.
        // @ts-ignore - navigation types
        navigation.navigate('ConfirmServer', {url: result.url, info: result.info});
      } else if (result.outcome === 'too_new') {
        setTooNew(true);
      } else {
        setError(checkProblemMessage(result.outcome));
      }
    } finally {
      setChecking(false);
    }
  };

  // A server this device has used before was confirmed then: one tap switches back.
  const switchToKnown = async (target: KnownServer) => {
    if (checking || switching) {
      return;
    }
    setSwitching(true);
    try {
      await switchServer(target.url);
    } catch {
      setSwitching(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      behavior={KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Surface style={[styles.surface, {backgroundColor: theme.colors.surface}]} elevation={1}>
          <Eyebrow>other servers</Eyebrow>
          <Text variant="headlineMedium" style={styles.title}>
            Use a different server
          </Text>
          <Text variant="bodyMedium" style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}>
            CoffeeShop.chat is open source, so other communities can run their own server. Enter the
            address of the one you want to join.
          </Text>

          {known.length > 0 && (
            <View style={styles.knownBox}>
              <Eyebrow style={styles.fieldLabel}>servers you have used</Eyebrow>
              <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
                {known.map((item, index) => (
                  <React.Fragment key={item.url}>
                    {index > 0 && <Divider style={{backgroundColor: theme.colors.outline}} />}
                    <SettingsOption
                      icon="server"
                      title={item.name}
                      subtitle={serverHost(item.url)}
                      onPress={() => switchToKnown(item)}
                      disabled={switching}
                    />
                  </React.Fragment>
                ))}
              </Surface>
            </View>
          )}

          <Text
            variant="labelLarge"
            style={[styles.fieldLabel, {color: error ? theme.colors.error : theme.colors.onSurface}]}>
            Server address
          </Text>
          <TextInput
            mode="flat"
            value={address}
            onChangeText={value => {
              setAddress(value);
              setError('');
              setTooNew(false);
            }}
            placeholder="chat.example.org"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            left={<TextInput.Affix text="https://" />}
            onSubmitEditing={check}
            style={styles.addressInput}
            underlineColor={theme.colors.outline}
            activeUnderlineColor={theme.colors.primary}
            testID="input-server-address"
          />
          {error ? (
            <Text style={[styles.inlineError, {color: theme.colors.error}]} testID="text-server-error">
              ✕ {error}
            </Text>
          ) : (
            !tooNew && (
              <Text
                variant="bodySmall"
                style={[styles.inlineError, {color: theme.colors.onSurfaceVariant}]}
                testID="text-secure-hint">
                {SECURE_ONLY_HINT}
              </Text>
            )
          )}
          {tooNew && (
            <View style={styles.callout}>
              <WarnCallout icon="update" testID="callout-too-new">
                {TOO_NEW_MESSAGE}
              </WarnCallout>
            </View>
          )}
          <Button
            mode="contained"
            onPress={check}
            disabled={!address.trim() || checking || switching}
            loading={checking}
            style={styles.ctaButton}
            contentStyle={styles.ctaContent}
            testID="button-check-server">
            {error || tooNew ? 'Check again' : 'Check server'}
          </Button>
          <Button
            mode="text"
            textColor={theme.colors.cremaText}
            onPress={() => navigation.goBack()}
            style={styles.stayButton}
            testID="button-stay">
            {`Stay on ${serverHost(server)}`}
          </Button>

          <View style={[styles.shareHint, {borderColor: theme.colors.outline}]}>
            <Icon source="link-variant" size={18} color={theme.colors.onSurfaceVariant} />
            <Text variant="bodySmall" style={[styles.shareHintText, {color: theme.colors.onSurfaceVariant}]}>
              {SHARE_LINK_HINT}
            </Text>
          </View>
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 20},
  knownBox: {marginBottom: 20},
  group: {borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  fieldLabel: {marginBottom: 6},
  addressInput: {backgroundColor: 'transparent'},
  inlineError: {marginTop: 6, marginBottom: 4},
  callout: {marginTop: 12},
  ctaButton: {marginTop: 12, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
  stayButton: {marginTop: 8},
  shareHint: {
    marginTop: 20,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 14,
  },
  shareHintText: {flex: 1},
});

export default ChooseServerScreen;
