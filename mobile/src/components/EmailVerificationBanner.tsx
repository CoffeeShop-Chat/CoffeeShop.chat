import React, {useState} from 'react';
import {Banner} from 'react-native-paper';
import {useUser} from '@contexts/UserContext';
import {useNavigation} from '@react-navigation/native';
import {useQuery} from '@tanstack/react-query';
import apiClient from '@services/apiClient';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface EmailCredentialStatus {
  hasEmail: boolean;
  email?: string;
  emailVerified?: boolean;
  hasPassword?: boolean;
}

/**
 * Email Verification Banner
 *
 * Shows a dismissible banner when the user has an email but hasn't verified it yet.
 * Non-blocking - allows users to continue using the app while showing a reminder.
 */
export function EmailVerificationBanner() {
  const theme = useAppTheme();
  const {user} = useUser();
  const navigation = useNavigation();
  const [isDismissed, setIsDismissed] = useState(false);

  // Fetch email credential status
  const {data: emailStatus} = useQuery({
    queryKey: ['emailCredential', user?.id],
    queryFn: async () => {
      return await apiClient.get<EmailCredentialStatus>('/api/users/email-credential');
    },
    enabled: !!user,
    staleTime: 60000, // 1 minute
  });

  // Don't show if:
  // - No user
  // - No email linked
  // - Email is already verified
  // - User manually dismissed it
  if (!user || !emailStatus?.hasEmail || emailStatus?.emailVerified || isDismissed) {
    return null;
  }

  return (
    <Banner
      visible={true}
      icon="alert-circle"
      actions={[
        {
          label: 'Verify',
          onPress: () => navigation.navigate('Settings' as never),
        },
        {
          label: 'Dismiss',
          onPress: () => setIsDismissed(true),
        },
      ]}
      style={{backgroundColor: `${theme.colors.warn}1A`}}>
      Please verify your email to enable cross-device login.
    </Banner>
  );
}

export default EmailVerificationBanner;
