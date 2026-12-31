import {version} from '../../../app.json';
import React, {useState, useEffect} from 'react';
import {View, StyleSheet, ScrollView, Alert, Linking} from 'react-native';
import {Appbar, Text, Divider, Surface, Menu, Button, Dialog, Portal, TextInput} from 'react-native-paper';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {useNotifications} from '@contexts/NotificationContext';
import {useThemeContext} from '@contexts/ThemeContext';
import {useServer} from '@contexts/ServerContext';
import {serverHost} from '@utils/serverAddress';
import {PUSH_UNAVAILABLE_MESSAGE, sourceCodeRow} from '@utils/serverCopy';
import {SettingsOption} from '@components/SettingsOption';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import apiClient from '@services/apiClient';
import {useServerInfo} from '@/hooks/useServerInfo';
import {SignOutDialog} from '@components/SignOutDialog';
import {ApiError} from '@utils/apiError';
import {meetsPasswordRule, PASSWORD_RULE} from '@utils/passwordRules';
import {signOutDeletesAccount, signOutRisk} from '@utils/signOutCopy';
import {DELETE_ACCOUNT_CONFIRM, DELETE_ACCOUNT_SUBTITLE} from '@utils/deleteAccountCopy';
import {exportMyData, ExportTooLargeError} from '@services/dataExport';
import {
  EXPORT_FAILED_ALERT,
  EXPORT_ROW_BUSY,
  EXPORT_ROW_SUBTITLE,
  EXPORT_ROW_TITLE,
  EXPORT_TOO_LARGE_ALERT,
  exportDoneAlert,
} from '@utils/dataExportCopy';

interface EmailCredentialStatus {
  hasEmail: boolean;
  email?: string;
  emailVerified?: boolean;
  hasPassword?: boolean;
}

export function SettingsScreen() {
  const theme = useAppTheme();
  const navigation = useNavigation();
  const route = useRoute<RouteProp<Record<string, {openLinkEmail?: boolean} | undefined>, string>>();
  const {user, setUser, logout} = useUser();
  const {hasPermission, requestPermission, fcmToken, pushAvailable} = useNotifications();
  const {themeMode, setThemeMode} = useThemeContext();
  const {server, isDefault} = useServer();
  const queryClient = useQueryClient();

  const privacyKey = ['dmPrivacy', server, user?.id];
  const privacy = useQuery({
    queryKey: privacyKey,
    queryFn: () => apiClient.get<{allowNewDms: boolean}>('/api/users/me/dm-privacy'),
    enabled: !!user,
    staleTime: 0,
  });
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const savePrivacy = async (allowNewDms: boolean) => {
    setSavingPrivacy(true);
    try {
      const saved = await apiClient.put('/api/users/me/dm-privacy', {allowNewDms});
      queryClient.setQueryData(privacyKey, saved);
    } catch {
      Alert.alert('Could not save message settings', 'Please try again.');
    } finally {
      setSavingPrivacy(false);
    }
  };

  // Fetch email credential status
  const {data: emailStatus} = useQuery({
    queryKey: ['emailCredential', user?.id],
    queryFn: async () => {
      return await apiClient.get<EmailCredentialStatus>('/api/users/email-credential');
    },
    enabled: !!user,
    staleTime: 60000, // 1 minute
  });

  // Settings state
  const onlineKey = ['onlineStatus', server, user?.id];
  const online = useQuery({
    queryKey: onlineKey,
    queryFn: () => apiClient.get<{showOnlineStatus: boolean}>('/api/users/me/online-status'),
    enabled: !!user,
    staleTime: 0,
    retry: false,
  });
  const [savingOnline, setSavingOnline] = useState(false);
  const saveOnline = async (showOnlineStatus: boolean) => {
    setSavingOnline(true);
    try {
      await queryClient.cancelQueries({queryKey: onlineKey});
      const saved = await apiClient.put('/api/users/me/online-status', {showOnlineStatus});
      queryClient.setQueryData(onlineKey, saved);
    } catch {
      Alert.alert('Could not save online status', 'Please try again.');
      await online.refetch();
    } finally {
      setSavingOnline(false);
    }
  };
  // Where this server says its source code is (the code is AGPL).
  const sourceRow = sourceCodeRow(useServerInfo());

  // The pages that draw the documents, not the Markdown files: a browser shows
  // a file as raw text whose lines break in odd places on a phone.
  const openDocument = async (path: '/terms' | '/privacy') => {
    try {
      await Linking.openURL(server + path);
    } catch {
      Alert.alert('Could not open the document', 'Please try again.');
    }
  };
  const [themeMenuVisible, setThemeMenuVisible] = useState(false);
  const [linkEmailDialogVisible, setLinkEmailDialogVisible] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLinkingEmail, setIsLinkingEmail] = useState(false);
  const [, setIsResendingVerification] = useState(false);
  const [deleteAccountDialogVisible, setDeleteAccountDialogVisible] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  // Deep-link entry (e.g. the Duels "Save your rank" CTA): auto-open the
  // link-email dialog once, unless an email is already linked. Wait until the
  // credential status has loaded, and clear the param after handling so the
  // dialog doesn't reopen after the user dismisses it.
  useEffect(() => {
    if (!route.params?.openLinkEmail || emailStatus === undefined) return;
    if (!emailStatus.hasEmail) {
      setLinkEmailDialogVisible(true);
    }
    navigation.setParams({openLinkEmail: undefined} as never);
  }, [route.params?.openLinkEmail, emailStatus, navigation]);

  // Export my data: the person's own copy, as a file (services/dataExport.ts).
  const [exportingData, setExportingData] = useState(false);
  const handleExportData = async () => {
    setExportingData(true);
    try {
      const done = exportDoneAlert(await exportMyData(user?.username));
      if (done) {
        Alert.alert(done.title, done.message);
      }
    } catch (error) {
      const alert = error instanceof ExportTooLargeError ? EXPORT_TOO_LARGE_ALERT : EXPORT_FAILED_ALERT;
      Alert.alert(alert.title, alert.message);
    } finally {
      setExportingData(false);
    }
  };

  // Sign out. The warning says what is lost; see SignOutDialog.
  const [signOutVisible, setSignOutVisible] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  const handleLogout = () => {
    setSignOutFailed(false);
    setSignOutVisible(true);
  };

  // "Sign out" / "Sign out anyway". With no email linked nobody could sign
  // back in, so the account is deleted as well, which is what the warning
  // says. The server has the last word: it answers 409 HAS_EMAIL instead of
  // deleting an account that does have an email, and then this is a plain
  // sign-out (UserContext#logout: POST /api/logout plus the local clean-up).
  const handleSignOut = async () => {
    setSignOutFailed(false);
    setSigningOut(true);
    try {
      let deleted = false;
      if (signOutDeletesAccount(emailStatus)) {
        try {
          await apiClient.delete('/api/users/me?onlyIfAnonymous=1');
          deleted = true;
        } catch (error) {
          if (!(error instanceof ApiError && error.code === 'HAS_EMAIL')) {
            throw error;
          }
        }
      }
      setSignOutVisible(false);
      if (deleted) {
        // The session went with the account: only the phone is left to clear.
        await apiClient.clearSession();
        queryClient.clear();
        setUser(null);
      } else {
        await logout();
      }
    } catch {
      setSignOutFailed(true);
    } finally {
      setSigningOut(false);
    }
  };

  // Handle link email
  const handleLinkEmail = async () => {
    if (!email || !password || !confirmPassword) {
      Alert.alert('Error', 'Please fill in all fields');
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert('Error', 'Passwords do not match');
      return;
    }

    if (!meetsPasswordRule(password)) {
      Alert.alert('Error', PASSWORD_RULE);
      return;
    }

    setIsLinkingEmail(true);

    try {
      await apiClient.post('/api/users/link-email', {
        email,
        password,
        authMethod: 'password',
      });

      Alert.alert(
        'Success',
        'Email linked successfully! A verification email has been sent.',
      );

      // Update user context
      if (user) {
        setUser({...user, email});
      }

      // Invalidate email credential query to refetch status
      queryClient.invalidateQueries({queryKey: ['emailCredential']});

      // Close dialog and reset fields
      setLinkEmailDialogVisible(false);
      setEmail('');
      setPassword('');
      setConfirmPassword('');
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to link email');
    } finally {
      setIsLinkingEmail(false);
    }
  };

  // Handle resend verification
  const handleResendVerification = async () => {
    setIsResendingVerification(true);
    try {
      await apiClient.post('/api/users/resend-verification');
      Alert.alert('Success', 'Verification email sent! Check your inbox.');
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to resend verification email');
    } finally {
      setIsResendingVerification(false);
    }
  };

  // Handle delete account — step 1: a plain confirm Alert (works on both platforms).
  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Account',
      DELETE_ACCOUNT_CONFIRM,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Delete',
          style: 'destructive',
          // Alert.prompt is iOS-only and silently no-ops on Android, so step 2
          // (typing "DELETE" to confirm) is a cross-platform Paper Dialog instead.
          onPress: () => setDeleteAccountDialogVisible(true),
        },
      ],
    );
  };

  const dismissDeleteAccountDialog = () => {
    setDeleteAccountDialogVisible(false);
    setDeleteConfirmText('');
  };

  // Handle delete account — step 2: type-to-confirm, then call the API.
  const handleConfirmDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      return;
    }

    setIsDeletingAccount(true);
    try {
      await apiClient.delete('/api/users/me');
      // Clear cookies + the csrf_token Keychain entry + the in-memory CSRF
      // token — the same cleanup UserContext#logout performs via apiClient.
      await apiClient.clearSession();
      setUser(null);
      dismissDeleteAccountDialog();
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to delete account');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const rule = <Divider style={{backgroundColor: theme.colors.outline}} />;

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {/* Header */}
      <Appbar.Header>
        <Appbar.BackAction onPress={() => navigation.goBack()} />
        <Appbar.Content title="Settings" />
      </Appbar.Header>

      {/* Content */}
      <ScrollView style={styles.scrollView}>
        {/* Account Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            ACCOUNT
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          <SettingsOption
            icon="account-circle"
            title="Username"
            value={user?.username}
            onPress={() => {}}
            showChevron={false}
          />
          {rule}

          {user?.email ? (
            <>
              <SettingsOption
                icon="email"
                title="Email"
                value={user.email}
                onPress={() => {}}
                showChevron={false}
              />

              {/* Verification Status */}
              {!emailStatus?.emailVerified && (
                <>
                  {rule}
                  <SettingsOption
                    icon="alert-circle"
                    title="Email Not Verified"
                    subtitle="Tap to resend verification email"
                    onPress={handleResendVerification}
                    showChevron={true}
                  />
                </>
              )}

              {emailStatus?.emailVerified && (
                <>
                  {rule}
                  <SettingsOption
                    icon="check-circle"
                    title="Email Verified"
                    subtitle="Your email is verified"
                    showChevron={false}
                  />
                </>
              )}
            </>
          ) : (
            <SettingsOption
              icon="email-plus"
              title="Link Email"
              subtitle="Enable cross-device login"
              onPress={() => setLinkEmailDialogVisible(true)}
              showChevron={true}
            />
          )}
        </Surface>

        {/* Appearance Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            APPEARANCE
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          <View style={styles.themeOption}>
            <View style={styles.themeInfo}>
              <Text variant="bodyLarge" style={{color: theme.colors.onSurface}}>
                Theme
              </Text>
              <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
                {themeMode === 'system' ? 'System default' : themeMode === 'dark' ? 'Dark mode' : 'Light mode'}
              </Text>
            </View>
            <Menu
              visible={themeMenuVisible}
              onDismiss={() => setThemeMenuVisible(false)}
              anchor={
                <Button
                  mode="outlined"
                  onPress={() => setThemeMenuVisible(true)}
                  style={styles.themeButton}>
                  {themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light'}
                </Button>
              }>
              <Menu.Item
                onPress={() => {
                  setThemeMode('light');
                  setThemeMenuVisible(false);
                }}
                title="Light"
                leadingIcon={themeMode === 'light' ? 'check' : undefined}
              />
              <Menu.Item
                onPress={() => {
                  setThemeMode('dark');
                  setThemeMenuVisible(false);
                }}
                title="Dark"
                leadingIcon={themeMode === 'dark' ? 'check' : undefined}
              />
              <Menu.Item
                onPress={() => {
                  setThemeMode('system');
                  setThemeMenuVisible(false);
                }}
                title="System"
                leadingIcon={themeMode === 'system' ? 'check' : undefined}
              />
            </Menu>
          </View>
        </Surface>

        {/* Privacy Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            PRIVACY
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          {privacy.isError ? (
            <Button onPress={() => privacy.refetch()}>Retry message settings</Button>
          ) : (
            <SettingsOption
              icon="message-lock-outline"
              title="Allow new direct messages"
              subtitle="Turn this off so only people you’ve messaged can reply. Support and game bots still work."
              type="switch"
              disabled={!privacy.data || savingPrivacy}
              switchValue={privacy.data?.allowNewDms ?? false}
              onSwitchChange={savePrivacy}
            />
          )}
          {rule}
          {online.isError ? (
            <Button onPress={() => online.refetch()}>Retry online status</Button>
          ) : (
            <SettingsOption
              icon="eye"
              title="Show Online Status"
              subtitle="Show your activity indicator to others. Turning this off keeps your profile in Discover."
              type="switch"
              disabled={!online.data || savingOnline}
              switchValue={online.data?.showOnlineStatus ?? false}
              onSwitchChange={saveOnline}
            />
          )}
          {rule}

          <SettingsOption
            icon="account-group"
            title="Friends"
            subtitle="View friends and pending requests"
            onPress={() => navigation.navigate('Friends' as never)}
          />
          {rule}

          <SettingsOption
            icon="account-cancel"
            title="Ignored people"
            subtitle="See who you ignore, and stop ignoring them"
            onPress={() => navigation.navigate('IgnoredUsers' as never)}
          />
          {rule}

          {/* The same file the website gives. An account made here with no
              email cannot sign in there, so this is its only way to a copy. */}
          <SettingsOption
            icon="download"
            title={EXPORT_ROW_TITLE}
            subtitle={exportingData ? EXPORT_ROW_BUSY : EXPORT_ROW_SUBTITLE}
            onPress={handleExportData}
            disabled={exportingData}
            showChevron={false}
          />
        </Surface>

        {/* Notifications Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            NOTIFICATIONS
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          {pushAvailable === false ? (
            <SettingsOption
              icon="bell-off"
              title="Push Notifications"
              subtitle={PUSH_UNAVAILABLE_MESSAGE}
              showChevron={false}
            />
          ) : (
            <SettingsOption
              icon="bell"
              title="Push Notifications"
              subtitle={
                hasPermission
                  ? 'Notifications enabled'
                  : 'Tap to enable notifications'
              }
              type="switch"
              switchValue={hasPermission}
              onSwitchChange={async enabled => {
                if (enabled) {
                  const granted = await requestPermission();
                  if (!granted) {
                    Alert.alert(
                      'Permission Required',
                      'To enable notifications, please allow notification permission in your device settings.',
                      [
                        {text: 'Cancel', style: 'cancel'},
                        {
                          text: 'Open Settings',
                          onPress: () => Linking.openSettings(),
                        },
                      ],
                    );
                  }
                } else {
                  Alert.alert(
                    'Disable Notifications',
                    'To disable notifications, please turn them off in your device settings.',
                    [
                      {text: 'Cancel', style: 'cancel'},
                      {
                        text: 'Open Settings',
                        onPress: () => Linking.openSettings(),
                      },
                    ],
                  );
                }
              }}
            />
          )}

          {fcmToken && (
            <>
              {rule}
              <SettingsOption
                icon="key"
                title="FCM Token"
                subtitle="Tap to copy device token"
                onPress={() => {
                  Alert.alert(
                    'FCM Token',
                    fcmToken,
                    [
                      {text: 'OK'},
                    ],
                  );
                }}
              />
            </>
          )}
        </Surface>

        {/* Server Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            SERVER
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          <SettingsOption
            icon="server"
            title="Server"
            value={serverHost(server)}
            showChevron={false}
          />
          {rule}

          <SettingsOption
            icon="swap-horizontal"
            title="Switch server"
            subtitle="Each server keeps its own sign-in on this phone. Switching does not log you out here."
            onPress={() => {
              // @ts-ignore - navigation types
              navigation.navigate('ChooseServer', {fromSettings: true});
            }}
          />
        </Surface>

        {/* About Section */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.onSurfaceVariant}]}>
            ABOUT
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.outline}]} elevation={0}>
          <SettingsOption
            icon="information"
            title="Version"
            value={version}
            showChevron={false}
          />
          {rule}

          <SettingsOption
            icon="file-document"
            title="Terms of Service"
            onPress={() => openDocument('/terms')}
          />
          {rule}

          <SettingsOption
            icon="shield-lock"
            title="Privacy Policy"
            onPress={() => openDocument('/privacy')}
          />
          {sourceRow && (
            <>
              {rule}
              <SettingsOption
                icon="code-tags"
                title="Source code"
                subtitle={sourceRow.subtitle}
                subtitleTone={sourceRow.url ? 'default' : 'warn'}
                trailingIcon="open-in-new"
                onPress={
                  sourceRow.url
                    ? () => {
                        Linking.openURL(sourceRow.url as string).catch(() => {});
                      }
                    : undefined
                }
              />
            </>
          )}
        </Surface>

        {/* Danger Zone */}
        <View style={styles.sectionHeader}>
          <Text variant="labelSmall" style={[styles.sectionTitle, {color: theme.colors.error}]}>
            DANGER ZONE
          </Text>
        </View>

        <Surface style={[styles.group, {borderColor: theme.colors.error}]} elevation={0}>
          <SettingsOption
            icon="logout"
            title="Sign out"
            type="danger"
            onPress={handleLogout}
            showChevron={false}
          />
          <Divider style={{backgroundColor: theme.colors.error}} />

          <SettingsOption
            icon="delete"
            title="Delete Account"
            subtitle={DELETE_ACCOUNT_SUBTITLE}
            type="danger"
            onPress={handleDeleteAccount}
            showChevron={false}
          />
        </Surface>

        <View style={styles.bottomPadding} />
      </ScrollView>

      <SignOutDialog
        visible={signOutVisible}
        risk={signOutRisk(emailStatus)}
        username={user?.username}
        serverName={isDefault ? null : serverHost(server)}
        busy={signingOut}
        failed={signOutFailed}
        onStay={() => setSignOutVisible(false)}
        onLinkEmail={() => {
          setSignOutVisible(false);
          setLinkEmailDialogVisible(true);
        }}
        onSignOut={handleSignOut}
      />

      {/* Link Email Dialog */}
      <Portal>
        <Dialog
          visible={linkEmailDialogVisible}
          onDismiss={() => setLinkEmailDialogVisible(false)}>
          <Dialog.Title>Link Email Account</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={{marginBottom: 16, color: theme.colors.onSurface}}>
              Link an email and password to enable cross-device login
            </Text>

            <TextInput
              mode="outlined"
              label="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              style={{marginBottom: 12}}
            />

            <TextInput
              mode="outlined"
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              style={{marginBottom: 12}}
            />

            <TextInput
              mode="outlined"
              label="Confirm Password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
              autoCapitalize="none"
            />

            <Text variant="bodySmall" style={{marginTop: 12, color: theme.colors.onSurfaceVariant}}>
              {PASSWORD_RULE}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setLinkEmailDialogVisible(false)}>
              Cancel
            </Button>
            <Button
              onPress={handleLinkEmail}
              loading={isLinkingEmail}
              disabled={isLinkingEmail}>
              Link Email
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>

      {/* Delete Account Confirmation Dialog (cross-platform type-DELETE step) */}
      <Portal>
        <Dialog
          visible={deleteAccountDialogVisible}
          onDismiss={dismissDeleteAccountDialog}
          dismissable={!isDeletingAccount}>
          <Dialog.Title>Confirm Deletion</Dialog.Title>
          <Dialog.Content>
            <Text
              variant="bodyMedium"
              style={[styles.dialogBodyText, {color: theme.colors.onSurface}]}>
              This is permanent and cannot be undone. Type DELETE below to confirm account
              deletion.
            </Text>

            <TextInput
              mode="outlined"
              label="Type DELETE to confirm"
              value={deleteConfirmText}
              onChangeText={setDeleteConfirmText}
              autoCapitalize="characters"
              autoCorrect={false}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              onPress={dismissDeleteAccountDialog}
              disabled={isDeletingAccount}
              contentStyle={styles.dialogButtonContent}>
              Cancel
            </Button>
            <Button
              onPress={handleConfirmDeleteAccount}
              loading={isDeletingAccount}
              disabled={isDeletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
              textColor={theme.colors.error}
              contentStyle={styles.dialogButtonContent}>
              Delete Account
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  sectionHeader: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 8,
  },
  sectionTitle: {
    fontSize: 12,
    letterSpacing: 1.4,
  },
  group: {
    marginHorizontal: 16,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  bottomPadding: {
    height: 32,
  },
  themeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 64,
  },
  themeInfo: {
    flex: 1,
  },
  themeButton: {
    minWidth: 100,
  },
  dialogButtonContent: {
    height: 48,
  },
  dialogBodyText: {
    marginBottom: 16,
  },
});

export default SettingsScreen;
