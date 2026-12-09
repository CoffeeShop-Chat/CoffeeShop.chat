import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from 'react';
import {View, StyleSheet} from 'react-native';
import type {ServerInfo} from '@shared/schema';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {
  DEFAULT_SERVER,
  getActiveServer,
  loadServerStore,
  setActiveServer,
} from '@services/serverStore';
import {migrateLegacySignIn} from '@services/legacySignInMigration';
import {joinApi} from '@services/joinApi';
import {inviteApi} from '@services/inviteApi';
import {clearAttestationCache} from '@services/attestation';
import {unregisterPushFromActiveServer} from '@services/pushRegistration';
import {queryClient} from '@services/queryClient';

interface ServerContextType {
  /** The server the app is talking to, as `https://host[:port]`. */
  server: string;
  /** True when that is the server this build ships with. */
  isDefault: boolean;
  /**
   * Switch to another server (an address already normalised and checked). The
   * old server's sign-in stays on the device; everything held in memory for it
   * is dropped. Pass the server's info when it was just fetched.
   */
  switchServer: (url: string, info?: ServerInfo) => Promise<void>;
}

const ServerContext = createContext<ServerContextType | undefined>(undefined);

/**
 * Loads the server choice before anything below it renders, and owns the
 * switch. Everything below is keyed by the server: switching unmounts the user,
 * the socket, notifications and navigation, and mounts them fresh for the new
 * server — so no state from one server can show up on another.
 */
export function ServerProvider({children}: {children: ReactNode}) {
  const theme = useAppTheme();
  const [server, setServer] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadServerStore();
      // Versions before per-server sign-in talked to the default server only.
      await migrateLegacySignIn(DEFAULT_SERVER);
      if (!cancelled) {
        setServer(getActiveServer());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const switchServer = useCallback(async (url: string, info?: ServerInfo) => {
    if (url === getActiveServer()) {
      return;
    }
    // While still on the old server: ask it to stop pushing to this device.
    await unregisterPushFromActiveServer();
    await setActiveServer(url, info);
    // Nothing learned from one server may be shown or sent on another.
    joinApi.clearPolicyCache();
    inviteApi.clearRequiredCache();
    clearAttestationCache();
    queryClient.clear();
    setServer(url);
  }, []);

  if (!server) {
    // The saved choice is read before the first request is made.
    return <View style={[styles.fill, {backgroundColor: theme.colors.background}]} />;
  }

  return (
    <ServerContext.Provider value={{server, isDefault: server === DEFAULT_SERVER, switchServer}}>
      <React.Fragment key={server}>{children}</React.Fragment>
    </ServerContext.Provider>
  );
}

export function useServer() {
  const context = useContext(ServerContext);
  if (context === undefined) {
    throw new Error('useServer must be used within a ServerProvider');
  }
  return context;
}

const styles = StyleSheet.create({
  fill: {flex: 1},
});

export default ServerContext;
