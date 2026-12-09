import React, {useState} from 'react';
import {View, StyleSheet, ScrollView} from 'react-native';
import {Text, Button, Surface, Icon} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {ServerInfo} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {Eyebrow} from '@components/ui/Eyebrow';
import {WarnCallout} from '@components/ui/WarnCallout';
import {useServer} from '@contexts/ServerContext';
import {DEFAULT_SERVER} from '@services/serverStore';
import {appFirebaseProjectId} from '@services/appFirebase';
import {serverHost} from '@utils/serverAddress';
import {joinRuleSummary} from '@utils/joinPolicy';
import {
  FEATURE_UNAVAILABLE,
  FEATURE_WORKS,
  otherServerWarning,
  serverFeatureLines,
} from '@utils/serverCopy';

type ConfirmServerParams = {ConfirmServer: {url: string; info: ServerInfo}};

const NOT_STATED = 'Not stated';

/**
 * Confirm the server: who runs it, how to join, and what does and does not work
 * there. This screen is the person's informed choice — the app switches server
 * only from its button (or from a server already confirmed once).
 */
export function ConfirmServerScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<ConfirmServerParams, 'ConfirmServer'>>();
  const theme = useAppTheme();
  const {switchServer} = useServer();
  const {url, info} = route.params;
  const isDefault = url === DEFAULT_SERVER;
  const [switching, setSwitching] = useState(false);
  const lines = serverFeatureLines(isDefault, info, appFirebaseProjectId());

  const confirm = async () => {
    if (switching) {
      return;
    }
    setSwitching(true);
    try {
      // On success everything below ServerProvider is mounted afresh for the new
      // server, this screen included: there is nothing to navigate to from here.
      await switchServer(url, info);
    } catch {
      setSwitching(false);
    }
  };

  const detail = (label: string, value: string, testID: string) => (
    <View style={styles.detail}>
      <Eyebrow>{label}</Eyebrow>
      <Text variant="bodyLarge" style={{color: theme.colors.onSurface}} testID={testID}>
        {value}
      </Text>
    </View>
  );

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Surface style={[styles.surface, {backgroundColor: theme.colors.surface}]} elevation={1}>
          {isDefault ? (
            <>
              <Eyebrow>confirm</Eyebrow>
              <Text variant="headlineMedium" style={styles.title}>
                Confirm the server
              </Text>
              {detail('name', info.name, 'text-server-name')}
            </>
          ) : (
            <>
              <Eyebrow>{`not run by ${serverHost(DEFAULT_SERVER)}`}</Eyebrow>
              <Text variant="headlineMedium" style={styles.title} testID="text-server-name">
                {`Join ${info.name}?`}
              </Text>
            </>
          )}

          {detail('address', serverHost(url), 'text-server-address')}
          {detail('run by', info.operator.name ?? NOT_STATED, 'text-server-operator')}
          {detail('contact', info.operator.contact ?? NOT_STATED, 'text-server-contact')}
          {detail('joining', joinRuleSummary(info.join), 'text-server-join')}

          {!isDefault && (
            <View style={styles.callout}>
              <WarnCallout icon="alert" testID="callout-other-server">
                {otherServerWarning(serverHost(DEFAULT_SERVER))}
              </WarnCallout>
            </View>
          )}

          <Eyebrow style={styles.sectionLabel}>on this server</Eyebrow>
          {lines.map(line => (
            <View
              key={line.key}
              style={styles.feature}
              accessible
              accessibilityLabel={`${line.works ? FEATURE_WORKS : FEATURE_UNAVAILABLE} ${line.text}`}
              testID={`feature-${line.key}-${line.works ? 'yes' : 'no'}`}>
              <Icon
                source={line.works ? 'check' : 'cancel'}
                size={18}
                color={line.works ? theme.colors.success : theme.colors.onSurfaceVariant}
              />
              <Text
                variant="bodyMedium"
                style={[
                  styles.featureText,
                  {color: line.works ? theme.colors.onSurface : theme.colors.onSurfaceVariant},
                ]}>
                <Text variant="labelLarge" style={{color: theme.colors.onSurface}}>
                  {line.works ? FEATURE_WORKS : FEATURE_UNAVAILABLE}
                </Text>
                {` ${line.text}`}
              </Text>
            </View>
          ))}

          <Button
            mode="contained"
            onPress={confirm}
            disabled={switching}
            loading={switching}
            style={styles.ctaButton}
            contentStyle={styles.ctaContent}
            testID="button-confirm-server">
            {isDefault ? 'Use this server' : 'Continue to their Terms'}
          </Button>
          <Button
            mode="text"
            textColor={theme.colors.cremaText}
            onPress={() => navigation.goBack()}
            disabled={switching}
            style={styles.backButton}
            testID="button-cancel">
            Cancel
          </Button>
        </Surface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {flexGrow: 1, justifyContent: 'center', padding: 20},
  surface: {borderRadius: 18, padding: 24},
  title: {marginBottom: 16},
  detail: {marginBottom: 12, gap: 2},
  callout: {marginTop: 4, marginBottom: 16},
  sectionLabel: {marginTop: 4, marginBottom: 8},
  feature: {flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 8},
  featureText: {flex: 1},
  ctaButton: {marginTop: 12, borderRadius: 14, minHeight: 48},
  ctaContent: {height: 48},
  backButton: {marginTop: 8},
});

export default ConfirmServerScreen;
