import React, {useState} from 'react';
import {View, StyleSheet, ScrollView} from 'react-native';
import {
  Portal,
  Modal,
  Text,
  Button,
  Chip,
  TextInput,
  Divider,
  IconButton,
  Surface,
} from 'react-native-paper';
import {trackReportSubmitted} from '@services/analytics';
import apiClient from '@services/apiClient';
import {useAppTheme} from '@/theme/cafeQuotidien';

interface PostReportDialogProps {
  visible: boolean;
  onDismiss: () => void;
  postId: string;
  onSuccess?: () => void;
  onError?: (error: string) => void;
}

interface ReportCategory {
  id: string;
  title: string;
  icon: string;
  reasons: string[];
}

const reportCategories: ReportCategory[] = [
  {
    id: 'harassment',
    title: 'Harassment & Abuse',
    icon: 'alert-circle',
    reasons: [
      'Bullying or harassment',
      'Threats of violence or harm',
      'Child abuse or exploitation',
      'Hate speech or discrimination',
      'Targeted harassment',
    ],
  },
  {
    id: 'inappropriate',
    title: 'Inappropriate Content',
    icon: 'shield-alert',
    reasons: [
      'Spam or unwanted advertising',
      'Sexual content',
      'Graphic violence or disturbing content',
      'Self-harm or suicide content',
    ],
  },
  {
    id: 'deceptive',
    title: 'Misinformation',
    icon: 'eye-off',
    reasons: [
      'False information or fake news',
      'Scams or fraudulent content',
      'Misleading or deceptive claims',
      'Impersonation',
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy Violation',
    icon: 'account-alert',
    reasons: [
      'Sharing private information without consent',
      'Doxxing',
      'Revealing personal details',
      'Screenshot of private conversations',
    ],
  },
  {
    id: 'violations',
    title: 'Platform Violations',
    icon: 'cog-off',
    reasons: [
      'Illegal content',
      'Copyright infringement',
      'Promoting illegal activities',
      'Off-topic or inappropriate for feed',
    ],
  },
  {
    id: 'other',
    title: 'Other',
    icon: 'help-circle',
    reasons: ['Something else (please explain below)'],
  },
];

export function PostReportDialog({
  visible,
  onDismiss,
  postId,
  onSuccess,
  onError,
}: PostReportDialogProps) {
  const theme = useAppTheme();
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [customReason, setCustomReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const toggleCategory = (categoryId: string) => {
    setExpandedCategory(prev => (prev === categoryId ? null : categoryId));
  };

  const toggleReason = (reason: string) => {
    setSelectedReasons(prev =>
      prev.includes(reason)
        ? prev.filter(r => r !== reason)
        : [...prev, reason],
    );
  };

  const handleSubmit = async () => {
    if (selectedReasons.length === 0) {
      onError?.('Please select at least one reason for reporting this post.');
      return;
    }

    // If "Something else" is selected, require custom reason
    if (
      selectedReasons.includes('Something else (please explain below)') &&
      !customReason.trim()
    ) {
      onError?.('When selecting "Something else", please provide an explanation.');
      return;
    }

    setIsSubmitting(true);

    try {
      const reportData = {
        reasons: selectedReasons,
        customReason: customReason.trim() || null,
      };

      await apiClient.post(`/api/posts/${postId}/report`, reportData);

      // Track the report submission
      trackReportSubmitted({
        content_type: 'post',
        content_id: postId,
        reasons: selectedReasons,
        has_custom_reason: !!customReason.trim(),
      });

      onSuccess?.();
      handleClose();
    } catch (error: any) {
      console.error('Error submitting report:', error);
      onError?.(error.message || 'Failed to submit report. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    if (!isSubmitting) {
      setSelectedReasons([]);
      setCustomReason('');
      setExpandedCategory(null);
      onDismiss();
    }
  };

  const showCustomReasonInput = selectedReasons.includes(
    'Something else (please explain below)',
  );

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={handleClose}
        contentContainerStyle={[
          styles.modalContainer,
          {backgroundColor: theme.colors.surface},
        ]}>
        <View style={styles.header}>
          <View style={styles.headerContent}>
            <IconButton
              icon="alert-circle"
              iconColor={theme.colors.error}
              size={24}
            />
            <Text variant="titleLarge" style={styles.title}>
              Report Post
            </Text>
          </View>
          <IconButton
            icon="close"
            onPress={handleClose}
            disabled={isSubmitting}
          />
        </View>

        <Divider />

        <Text
          variant="bodyMedium"
          style={[styles.description, {color: theme.colors.onSurfaceVariant}]}>
          Please select the reason(s) for reporting this post. This will help us
          maintain a safe community.
        </Text>

        <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>
          {/* Categories */}
          {reportCategories.map(category => (
            <View key={category.id} style={styles.categoryContainer}>
              <Button
                mode="outlined"
                icon={category.icon}
                onPress={() => toggleCategory(category.id)}
                contentStyle={styles.categoryButtonContent}
                style={[
                  styles.categoryButton,
                  expandedCategory === category.id && {
                    borderColor: theme.colors.primary,
                  },
                ]}>
                {category.title}
              </Button>

              {expandedCategory === category.id && (
                <View style={styles.reasonsContainer}>
                  {category.reasons.map(reason => {
                    const isSelected = selectedReasons.includes(reason);
                    return (
                      <Chip
                        key={reason}
                        selected={isSelected}
                        onPress={() => toggleReason(reason)}
                        style={styles.reasonChip}
                        textStyle={styles.reasonChipText}
                        mode={isSelected ? 'flat' : 'outlined'}>
                        {reason}
                      </Chip>
                    );
                  })}
                </View>
              )}
            </View>
          ))}

          {/* Custom reason input */}
          {showCustomReasonInput && (
            <View style={styles.customReasonContainer}>
              <Text variant="labelLarge" style={styles.customReasonLabel}>
                Please explain:
              </Text>
              <TextInput
                value={customReason}
                onChangeText={setCustomReason}
                placeholder="Please provide details about your report..."
                mode="outlined"
                multiline
                numberOfLines={4}
                maxLength={500}
                disabled={isSubmitting}
                style={styles.customReasonInput}
              />
              <Text
                variant="bodySmall"
                style={[
                  styles.characterCount,
                  {color: theme.colors.onSurfaceVariant},
                ]}>
                {customReason.length}/500
              </Text>
            </View>
          )}

          {/* Selected reasons summary */}
          {selectedReasons.length > 0 && (
            <Surface style={styles.selectedSummary} elevation={1}>
              <Text variant="labelLarge" style={styles.summaryLabel}>
                Selected reasons ({selectedReasons.length}):
              </Text>
              <View style={styles.selectedChipsContainer}>
                {selectedReasons.map(reason => (
                  <Chip
                    key={reason}
                    onClose={() => toggleReason(reason)}
                    style={styles.selectedChip}
                    textStyle={styles.selectedChipText}
                    compact>
                    {reason.length > 25 ? `${reason.substring(0, 25)}...` : reason}
                  </Chip>
                ))}
              </View>
            </Surface>
          )}
        </ScrollView>

        <Divider style={styles.bottomDivider} />

        {/* Actions */}
        <View style={styles.actions}>
          <Button
            mode="outlined"
            onPress={handleClose}
            disabled={isSubmitting}
            style={styles.actionButton}>
            Cancel
          </Button>
          <Button
            mode="contained"
            onPress={handleSubmit}
            disabled={isSubmitting || selectedReasons.length === 0}
            loading={isSubmitting}
            buttonColor={theme.colors.error}
            style={styles.actionButton}>
            Submit Report
          </Button>
        </View>
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    margin: 20,
    borderRadius: 12,
    maxHeight: '85%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 8,
    paddingLeft: 4,
  },
  headerContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  title: {
    fontWeight: 'bold',
  },
  description: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  scrollView: {
    maxHeight: 400,
    paddingHorizontal: 16,
  },
  categoryContainer: {
    marginBottom: 8,
  },
  categoryButton: {
    justifyContent: 'flex-start',
  },
  categoryButtonContent: {
    justifyContent: 'flex-start',
  },
  reasonsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingTop: 8,
    paddingLeft: 8,
    gap: 8,
  },
  reasonChip: {
    marginBottom: 4,
  },
  reasonChipText: {
    fontSize: 12,
  },
  customReasonContainer: {
    marginTop: 16,
    marginBottom: 8,
  },
  customReasonLabel: {
    marginBottom: 8,
  },
  customReasonInput: {
    minHeight: 100,
  },
  characterCount: {
    textAlign: 'right',
    marginTop: 4,
  },
  selectedSummary: {
    marginTop: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 8,
  },
  summaryLabel: {
    marginBottom: 8,
  },
  selectedChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectedChip: {
    marginBottom: 4,
  },
  selectedChipText: {
    fontSize: 11,
  },
  bottomDivider: {
    marginTop: 8,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    padding: 16,
    gap: 12,
  },
  actionButton: {
    flex: 1,
  },
});

export default PostReportDialog;
