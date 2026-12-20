import React, { useEffect, useState } from 'react';
import { Button, Linking, Text, View } from 'react-native';
import apiClient from '@services/apiClient';
import type { AgeCheckStatus } from '@shared/moderation';

const path = '/api/age-verification';

export default function AgeVerification() {
  const [check, setCheck] = useState<AgeCheckStatus | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiClient
      .get<{ check: AgeCheckStatus | null }>(path)
      .then(data => {
        if (active) setCheck(data.check);
      })
      .catch(() => {
        if (active) setError('Couldn’t load review details. Try again later.');
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(action: 'start' | 'refresh') {
    setBusy(true);
    setError('');
    try {
      const data = await apiClient.post<{
        check: AgeCheckStatus;
        url?: string;
      }>(
        path + '/' + action,
        action === 'start' ? { continueToProvider: true } : {},
      );
      setCheck(data.check);
      if (data.url || !data.check.canRefresh) setUrl(data.url || '');
    } catch {
      setError(
        'Couldn’t update the age check. Wait a few seconds and try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (!check && !error) return null;
  return (
    <View style={{ gap: 10, paddingVertical: 12 }}>
      {check && (
        <>
          <Text
            accessibilityRole="header"
            style={{ fontSize: 20, fontWeight: '700', color: '#332820' }}
          >
            Age verification
          </Text>
          <Text accessibilityLiveRegion="polite" style={{ color: '#332820' }}>
            {check.message}
          </Text>
          {(check.canStart || check.canRefresh) && (
            <Text style={{ color: '#332820' }}>
              Only continue if you’re 18 or older. Veriff may ask for an ID and
              a selfie on its site. We request an 18+ result. Never send
              documents by chat or email or share your link. You can ask the
              safety team for a manual review instead.
            </Text>
          )}
          {check.canStart && (
            <Button
              title="Create my Veriff link"
              disabled={busy}
              onPress={() => run('start')}
            />
          )}
          {!!url && (
            <Button
              title="Open Veriff"
              onPress={() => {
                if (
                  !/^https:\/\/(?:[a-z0-9-]+\.)+veriff\.(?:com|me)\//.test(url)
                ) {
                  setError('Invalid verification link.');
                  return;
                }
                Linking.openURL(url).catch(() =>
                  setError('Couldn’t open Veriff. Try again later.'),
                );
              }}
            />
          )}
          {check.canRefresh && (
            <Button
              title="Check result"
              disabled={busy}
              onPress={() => run('refresh')}
            />
          )}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: '#872920' }}>
          {error}
        </Text>
      )}
    </View>
  );
}
