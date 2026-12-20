import React, {useState, useEffect} from 'react';
import {View, StyleSheet, TouchableOpacity, Modal, Pressable} from 'react-native';
import {Text, Portal} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useQuery, useMutation} from '@tanstack/react-query';
import {apiClient} from '@services/apiClient';
import {queryClient} from '@services/queryClient';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {ratingSummary} from '@utils/ratingDisplay';

interface ClickableStarRatingProps {
  userId: string;
  conversationPartnerId?: string;
  currentUserId: string;
  showCount?: boolean;
  size?: 'small' | 'medium' | 'large';
}

export function ClickableStarRating({
  userId,
  conversationPartnerId,
  currentUserId,
  showCount = true,
  size = 'small',
}: ClickableStarRatingProps) {
  const theme = useAppTheme();
  const [rating, setRating] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const [showRatingModal, setShowRatingModal] = useState(false);

  // Check if user can rate (must have conversation with messages)
  const {data: eligibilityData} = useQuery({
    queryKey: ['canRate', userId],
    queryFn: async () => {
      return await apiClient.get<{canRate: boolean}>(
        `/api/ratings/can-rate/${userId}`,
      );
    },
    enabled: !!conversationPartnerId && userId !== currentUserId,
    staleTime: 300000, // 5 minutes
  });

  const canRate = eligibilityData?.canRate || false;

  // Fetch user's rating
  useEffect(() => {
    fetchUserRating();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const fetchUserRating = async () => {
    try {
      const data = await apiClient.get<{rating: number; count: number}>(
        `/api/users/${userId}/rating`,
      );
      setRating(data.rating ?? null);
      setCount(data.count || 0);
    } catch (error) {
      console.error('Error fetching user rating:', error);
      setRating(null);
      setCount(0);
    }
  };

  // Submit rating mutation
  const submitRatingMutation = useMutation({
    mutationFn: async (stars: number) => {
      return await apiClient.post('/api/ratings', {
        ratedUserId: userId,
        conversationPartnerId,
        rating: stars,
      });
    },
    onSuccess: () => {
      setShowRatingModal(false);
      fetchUserRating();
      // Invalidate queries
      queryClient.invalidateQueries({queryKey: ['canRate', userId]});
      queryClient.invalidateQueries({queryKey: ['userRating', userId]});
    },
    onError: (error) => {
      console.error('Error submitting rating:', error);
    },
  });

  const handleRatingPress = () => {
    if (conversationPartnerId && canRate) {
      setShowRatingModal(true);
    }
  };

  const handleSubmitRating = (stars: number) => {
    submitRatingMutation.mutate(stars);
  };

  const starSize = size === 'small' ? 14 : size === 'medium' ? 18 : 22;
  const textSize = size === 'small' ? 12 : size === 'medium' ? 14 : 16;

  const summary = ratingSummary(rating, count);

  return (
    <View style={styles.container}>
      <TouchableOpacity
        onPress={handleRatingPress}
        disabled={!conversationPartnerId || !canRate}
        style={styles.ratingButton}>
        <Icon
          name={summary.rated ? 'star' : 'star-outline'}
          size={starSize}
          color={summary.rated ? theme.colors.warn : theme.colors.onSurfaceVariant}
        />
        <Text
          style={[
            styles.rating,
            {fontSize: textSize, color: theme.colors.onSurfaceVariant},
          ]}>
          {summary.text}
        </Text>
        {showCount && summary.rated && (
          <Text
            style={[
              styles.count,
              {fontSize: textSize, color: theme.colors.onSurfaceVariant},
            ]}>
            ({count})
          </Text>
        )}
      </TouchableOpacity>

      {/* Rating Modal */}
      <Portal>
        <Modal
          visible={showRatingModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowRatingModal(false)}>
          <Pressable
            style={[styles.modalOverlay, {backgroundColor: theme.colors.backdrop}]}
            onPress={() => setShowRatingModal(false)}>
            <Pressable style={styles.modalContent} onPress={e => e.stopPropagation()}>
              <View
                style={[
                  styles.modalInner,
                  {
                    backgroundColor: theme.colors.surface,
                    shadowColor: theme.colors.shadow,
                  },
                ]}>
                <Text variant="titleMedium" style={styles.modalTitle}>
                  Rate this user
                </Text>

                {/* Star buttons */}
                <View style={styles.starsContainer}>
                  {[5, 4, 3, 2, 1].map(star => (
                    <TouchableOpacity
                      key={star}
                      style={[
                        styles.starButton,
                        {backgroundColor: theme.colors.surfaceVariant},
                      ]}
                      onPress={() => handleSubmitRating(star)}
                      disabled={submitRatingMutation.isPending}>
                      <Icon name="star" size={20} color={theme.colors.warn} />
                      <Text style={styles.starValue}>{star}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TouchableOpacity
                  onPress={() => setShowRatingModal(false)}
                  style={styles.cancelButton}>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    Cancel
                  </Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ratingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  rating: {
    fontWeight: '600',
  },
  count: {},
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    width: '80%',
    maxWidth: 300,
  },
  modalInner: {
    borderRadius: 16,
    padding: 24,
    elevation: 8,
    shadowOffset: {width: 0, height: 4},
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  modalTitle: {
    textAlign: 'center',
    marginBottom: 16,
  },
  starsContainer: {
    gap: 8,
  },
  starButton: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 8,
    gap: 12,
  },
  starValue: {
    fontSize: 16,
    fontWeight: '500',
  },
  cancelButton: {
    marginTop: 16,
    alignItems: 'center',
    padding: 8,
  },
});
