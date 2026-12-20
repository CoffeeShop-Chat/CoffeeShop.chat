import React, { useEffect, useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
import type { MyBan } from '@shared/banAppeals';
import apiClient from '@services/apiClient';

type BanStatus = MyBan & { message: string };
const path = '/api/ban-appeal';
const copy = { fontSize: 16, lineHeight: 24, color: '#332820' };

export default function BanAppeal() {
  const [ban, setBan] = useState<BanStatus | null>();
  const [statement, setStatement] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    apiClient
      .get<{ ban: BanStatus | null }>(path)
      .then(data => {
        if (active) setBan(data.ban);
      })
      .catch(() => {
        if (active)
          setError('Could not load appeal status. Check status to retry.');
      });
    return () => {
      active = false;
    };
  }, []);
  async function submit() {
    if (!ban || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiClient.post<{ message: string }>(path, {
        version: ban.version,
        statement: statement.trim(),
      });
      setStatement('');
      setBan({ ...ban, status: 'pending', message: result.message });
    } catch {
      setError(
        'Could not confirm submission. Check status before trying again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 14 }} accessibilityLiveRegion="polite">
      {ban === undefined && !error && (
        <Text style={copy}>Checking appeal status…</Text>
      )}
      {ban === null && (
        <Text style={copy}>
          This ban is no longer active. Check status to reload your account.
        </Text>
      )}
      {ban && (
        <>
          <Text style={copy}>
            {ban.expiresAt
              ? 'Ban ends ' + new Date(ban.expiresAt).toLocaleString()
              : 'This ban is permanent.'}
          </Text>
          <Text selectable style={copy}>
            {ban.message}
          </Text>
          {ban.policy === 'standard' && ban.status === 'available' && (
            <>
              <Text style={copy}>Your appeal</Text>
              <TextInput
                accessibilityLabel="Your appeal"
                multiline
                editable={!busy}
                maxLength={1000}
                value={statement}
                onChangeText={setStatement}
                style={{
                  ...copy,
                  backgroundColor: '#fff',
                  borderWidth: 1,
                  borderColor: '#99785a',
                  borderRadius: 12,
                  minHeight: 140,
                  padding: 12,
                  textAlignVertical: 'top',
                }}
              />
              <Text style={copy}>{statement.length}/1000 · Minimum 10</Text>
              <Button
                title={busy ? 'Submitting…' : 'Submit appeal'}
                disabled={busy || statement.trim().length < 10}
                onPress={submit}
              />
            </>
          )}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={copy}>
          {error}
        </Text>
      )}
    </View>
  );
}
