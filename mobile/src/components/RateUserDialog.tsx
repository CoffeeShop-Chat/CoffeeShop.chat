import React, {useEffect, useState} from 'react';
import {Modal, Pressable, StyleSheet, TouchableOpacity, View} from 'react-native';
import {ActivityIndicator, Portal, Text} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {apiClient} from '@services/apiClient';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {STARS, notYetMessage, rateErrorMessage, savedMessage} from '@utils/rateUser';

// The "Rate" action of a person's sheet, on Android and iPhone alike.
//
// It used to call Alert.prompt, which exists on iOS only (nothing happened on
// Android), and on iOS it never sent the rating (2026-12-25). This is the same
// five-row star picker the chat already used, as one dialog: it asks the
// server whether this person may be rated yet, saves the choice, and says what
// happened in the dialog itself.
type Props = {
  visible: boolean;
  userId: string;
  username: string;
  onDismiss: () => void;
};

export function RateUserDialog({visible, userId, username, onDismiss}: Props) {
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // A fresh dialog every time it opens.
  useEffect(() => {
    if (visible) {
      setSaved(null);
      setFailure(null);
    }
  }, [visible, userId]);

  const eligibility = useQuery({
    queryKey: ['canRate', userId],
    queryFn: () => apiClient.get<{canRate: boolean}>(`/api/ratings/can-rate/${userId}`),
    enabled: visible && !!userId,
    staleTime: 0,
    retry: false,
  });

  const submit = useMutation({
    mutationFn: (stars: number) =>
      apiClient.post('/api/ratings', {ratedUserId: userId, conversationPartnerId: userId, rating: stars}),
    onSuccess: (_data, stars) => {
      setFailure(null);
      setSaved(stars);
      for (const key of [['canRate', userId], ['userRating', userId], ['person-card', userId], ['activeUsers']]) {
        queryClient.invalidateQueries({queryKey: key});
      }
    },
    onError: error => setFailure(rateErrorMessage(error, username)),
  });

  if (!visible) return null;

  const checking = eligibility.isLoading;
  const allowed = eligibility.data?.canRate === true;
  const message =
    saved !== null
      ? savedMessage(saved, username)
      : failure ?? (eligibility.isError
        ? 'Could not check whether you can rate this person. Try again.'
        : !checking && !allowed
          ? notYetMessage(username)
          : null);
  const showStars = saved === null && !checking && allowed;

  return (
    <Portal>
      <Modal visible transparent animationType="fade" onRequestClose={onDismiss}>
        <Pressable
          style={[styles.overlay, {backgroundColor: theme.colors.backdrop}]}
          onPress={onDismiss}
          accessibilityLabel="Close">
          <Pressable style={styles.content} onPress={event => event.stopPropagation()}>
            <View
              testID="rate-dialog"
              style={[styles.inner, {backgroundColor: theme.colors.surface, shadowColor: theme.colors.shadow}]}>
              <Text variant="titleMedium" testID="rate-title" style={styles.title}>
                {`Rate ${username}`}
              </Text>

              {checking && <ActivityIndicator testID="rate-checking" />}

              {!!message && (
                <Text
                  variant="bodyMedium"
                  testID="rate-message"
                  style={[styles.message, {color: theme.colors.onSurface}]}>
                  {message}
                </Text>
              )}

              {showStars && (
                <View style={styles.stars}>
                  {STARS.map(stars => (
                    <TouchableOpacity
                      key={stars}
                      testID={`rate-${stars}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${stars} ${stars === 1 ? 'star' : 'stars'}`}
                      style={[styles.star, {backgroundColor: theme.colors.surfaceVariant}]}
                      onPress={() => submit.mutate(stars)}
                      disabled={submit.isPending}>
                      <Icon name="star" size={20} color={theme.colors.warn} />
                      <Text style={[styles.value, {color: theme.colors.onSurface}]}>{stars}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <TouchableOpacity
                testID="rate-close"
                accessibilityRole="button"
                onPress={onDismiss}
                style={styles.close}>
                <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
                  {showStars ? 'Cancel' : 'Close'}
                </Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  overlay: {flex: 1, justifyContent: 'center', alignItems: 'center'},
  content: {width: '80%', maxWidth: 300},
  inner: {
    borderRadius: 16,
    padding: 24,
    elevation: 8,
    shadowOffset: {width: 0, height: 4},
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  title: {textAlign: 'center', marginBottom: 16},
  message: {textAlign: 'center', marginBottom: 8},
  stars: {gap: 8},
  star: {flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 8, gap: 12},
  value: {fontSize: 16, fontWeight: '500'},
  close: {marginTop: 16, alignItems: 'center', padding: 8, minHeight: 44, justifyContent: 'center'},
});
