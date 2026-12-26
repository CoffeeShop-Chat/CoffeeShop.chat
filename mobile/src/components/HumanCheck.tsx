import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {ActivityIndicator, Button, Surface, Text} from 'react-native-paper';
import {WebView} from 'react-native-webview';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {apiClient} from '@services/apiClient';
import {getActiveServer} from '@services/serverStore';
import {HumanCheckError, humanCheckOrigins, readHumanCheckMessage} from '@utils/humanCheck';

export {HumanCheckError};

/** Long enough for a slow connection and a click; then the person can try again. */
const GIVE_UP_MS = 90_000;

type Pending = {
  server: string;
  resolve: (token: string) => void;
  reject: (error: Error) => void;
};

/**
 * The sign-up check. `getToken()` resolves to a one-use token, or undefined
 * when the active server has no check (or is an older version). Render
 * `element` last in the screen: it covers it while the check runs.
 */
export function useHumanCheck(): {getToken: () => Promise<string | undefined>; element: React.ReactNode} {
  const theme = useAppTheme();
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);

  const finish = useCallback((settle: (p: Pending) => void) => {
    // Take the cover away first, whatever else: it must never be left on the screen.
    setPending(null);
    const p = current.current;
    current.current = null;
    if (p) {
      settle(p);
    }
  }, []);
  const stop = useCallback(
    (reason: 'cancelled' | 'failed') => finish(p => p.reject(new HumanCheckError(reason))),
    [finish],
  );

  const getToken = useCallback(async () => {
    const server = getActiveServer();
    let required = false;
    try {
      const reply = await apiClient.get<{siteKey?: unknown}>('/api/signup/check');
      required = typeof reply?.siteKey === 'string' && reply.siteKey !== '';
    } catch {
      // An older server has no such address. Sign-up itself says if it needs a check.
    }
    if (!required) {
      return undefined;
    }
    return new Promise<string>((resolve, reject) => {
      const next = {server, resolve, reject};
      current.current = next;
      setPending(next);
    });
  }, []);

  useEffect(() => {
    if (!pending) {
      return;
    }
    const timer = setTimeout(() => stop('failed'), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [pending, stop]);
  useEffect(
    () => () => {
      current.current?.reject(new HumanCheckError('cancelled'));
      current.current = null;
    },
    [],
  );

  const element = pending ? (
    <View
      style={[styles.cover, {backgroundColor: theme.colors.backdrop}]}
      accessibilityViewIsModal
      testID="human-check">
      <Surface style={[styles.card, {backgroundColor: theme.colors.surface}]} elevation={2}>
        <Text variant="bodyMedium">Checking that you're a person…</Text>
        <View style={styles.box}>
          <WebView
            source={{uri: `${pending.server}/human-check?theme=${theme.dark ? 'dark' : 'light'}`}}
            originWhitelist={humanCheckOrigins(pending.server)}
            javaScriptEnabled
            domStorageEnabled
            style={styles.web}
            startInLoadingState
            renderLoading={() => <ActivityIndicator style={styles.loading} />}
            onMessage={event => {
              const message = readHumanCheckMessage(
                event.nativeEvent.data,
                event.nativeEvent.url,
                pending.server,
              );
              if (message?.type === 'token') {
                finish(p => p.resolve(message.token));
              } else if (message) {
                stop('failed');
              }
            }}
            onError={() => stop('failed')}
            onHttpError={event => {
              // Only the page itself; Cloudflare's own requests may answer 401 on purpose.
              if (event.nativeEvent.url.startsWith(`${pending.server}/human-check`)) {
                stop('failed');
              }
            }}
          />
        </View>
        <Button mode="text" onPress={() => stop('cancelled')} testID="human-check-cancel">
          Cancel
        </Button>
      </Surface>
    </View>
  ) : null;

  return {getToken, element};
}

const styles = StyleSheet.create({
  cover: {...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 20},
  card: {borderRadius: 18, paddingVertical: 20, paddingHorizontal: 12, alignItems: 'center', gap: 12},
  // Turnstile's box is 300 x 65.
  box: {width: 304, height: 72},
  web: {backgroundColor: 'transparent'},
  loading: {...StyleSheet.absoluteFillObject},
});
