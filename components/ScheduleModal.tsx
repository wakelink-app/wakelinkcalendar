import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { Switch } from 'react-native';
import { getDeviceTimezone, isValidTimeFormat } from '../utils/scheduleUtils';
import { useHapticPress } from '../hooks/useHapticPress';

interface ScheduleModalProps {
  visible: boolean;
  onClose: () => void;
  onSave: (config: {
    enabled: boolean;
    onTime: string;
    offTime: string;
    timezone: string;
  }) => Promise<void>;
  initialConfig?: {
    enabled: boolean;
    onTime: string;
    offTime: string;
    timezone: string;
  };
}

export function ScheduleModal({
  visible,
  onClose,
  onSave,
  initialConfig,
}: ScheduleModalProps) {
  const [enabled, setEnabled] = useState(initialConfig?.enabled || false);
  const [onTime, setOnTime] = useState(initialConfig?.onTime || '09:00');
  const [offTime, setOffTime] = useState(initialConfig?.offTime || '17:00');
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<{ onTime?: string; offTime?: string }>({});

  useEffect(() => {
    if (visible && initialConfig) {
      setEnabled(initialConfig.enabled);
      setOnTime(initialConfig.onTime || '09:00');
      setOffTime(initialConfig.offTime || '17:00');
      setErrors({});
    }
  }, [visible, initialConfig]);

  const validateTimes = (): boolean => {
    const newErrors: { onTime?: string; offTime?: string } = {};

    if (!isValidTimeFormat(onTime)) {
      newErrors.onTime = 'Invalid time format (use HH:mm)';
    }

    if (!isValidTimeFormat(offTime)) {
      newErrors.offTime = 'Invalid time format (use HH:mm)';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSave = useHapticPress(async () => {
    if (!validateTimes()) {
      return;
    }

    setIsSaving(true);
    try {
      await onSave({
        enabled,
        onTime,
        offTime,
        timezone: getDeviceTimezone(),
      });
      onClose();
    } catch (error) {
      console.error('Error saving schedule:', error);
    } finally {
      setIsSaving(false);
    }
  });

  const formatTimeInput = (text: string): string => {
    // Remove non-digits
    let digits = text.replace(/\D/g, '');
    
    // Limit to 4 digits
    if (digits.length > 4) {
      digits = digits.slice(0, 4);
    }

    // Format as HH:mm
    if (digits.length >= 3) {
      return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
    } else if (digits.length === 2) {
      return `${digits}:`;
    }
    return digits;
  };

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.modalContainer}
      >
        <TouchableOpacity
          style={styles.overlay}
          activeOpacity={1}
          onPress={onClose}
        >
          <TouchableOpacity activeOpacity={1} onPress={(e) => e.stopPropagation()}>
            <LinearGradient
              colors={Theme.gradients.miamiOcean as [string, string, string]}
              style={styles.modalContent}
            >
              <View style={styles.header}>
                <Text style={styles.title}>Schedule</Text>
                <TouchableOpacity
                  onPress={onClose}
                  style={styles.closeButton}
                  activeOpacity={0.8}
                >
                  <Ionicons name="close" size={24} color={Theme.colors.textPrimary} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
              >
                {/* Enable Schedule Switch */}
                <View style={styles.section}>
                  <View style={styles.switchRow}>
                    <View style={styles.switchLabelContainer}>
                      <Ionicons name="time-outline" size={20} color={Theme.colors.textPrimary} />
                      <Text style={styles.switchLabel}>Enable Schedule</Text>
                    </View>
                    <Switch
                      value={enabled}
                      onValueChange={setEnabled}
                      trackColor={{ false: 'rgba(255, 255, 255, 0.3)', true: '#4ADE80' }}
                      thumbColor="#FFFFFF"
                      ios_backgroundColor="rgba(255, 255, 255, 0.3)"
                    />
                  </View>
                </View>

                {enabled && (
                  <>
                    {/* Online Time */}
                    <View style={styles.section}>
                      <Text style={styles.label}>Online at</Text>
                      <View style={styles.timeInputContainer}>
                        <Ionicons name="sunny-outline" size={20} color={Theme.colors.textSecondary} />
                        <TextInput
                          style={[styles.timeInput, errors.onTime && styles.timeInputError]}
                          value={onTime}
                          onChangeText={(text) => {
                            const formatted = formatTimeInput(text);
                            setOnTime(formatted);
                            if (errors.onTime) {
                              setErrors({ ...errors, onTime: undefined });
                            }
                          }}
                          placeholder="09:00"
                          placeholderTextColor="rgba(255, 255, 255, 0.5)"
                          keyboardType="numeric"
                          maxLength={5}
                        />
                      </View>
                      {errors.onTime && (
                        <Text style={styles.errorText}>{errors.onTime}</Text>
                      )}
                    </View>

                    {/* Offline Time */}
                    <View style={styles.section}>
                      <Text style={styles.label}>Offline at</Text>
                      <View style={styles.timeInputContainer}>
                        <Ionicons name="moon-outline" size={20} color={Theme.colors.textSecondary} />
                        <TextInput
                          style={[styles.timeInput, errors.offTime && styles.timeInputError]}
                          value={offTime}
                          onChangeText={(text) => {
                            const formatted = formatTimeInput(text);
                            setOffTime(formatted);
                            if (errors.offTime) {
                              setErrors({ ...errors, offTime: undefined });
                            }
                          }}
                          placeholder="17:00"
                          placeholderTextColor="rgba(255, 255, 255, 0.5)"
                          keyboardType="numeric"
                          maxLength={5}
                        />
                      </View>
                      {errors.offTime && (
                        <Text style={styles.errorText}>{errors.offTime}</Text>
                      )}
                    </View>

                    {/* Timezone Note */}
                    <View style={styles.noteContainer}>
                      <Ionicons name="information-circle-outline" size={16} color={Theme.colors.textSecondary} />
                      <Text style={styles.noteText}>
                        Using device timezone: {getDeviceTimezone()}
                      </Text>
                    </View>

                    {/* Info Note */}
                    <View style={styles.noteContainer}>
                      <Ionicons name="information-circle-outline" size={16} color={Theme.colors.textSecondary} />
                      <Text style={styles.noteText}>
                        Schedule runs when the app is active. We'll add true background scheduling in a future update.
                      </Text>
                    </View>
                  </>
                )}
              </ScrollView>

              {/* Save Button */}
              <View style={styles.footer}>
                <TouchableOpacity
                  style={[styles.saveButton, isSaving && styles.saveButtonDisabled]}
                  onPress={handleSave}
                  disabled={isSaving}
                  activeOpacity={0.8}
                >
                  <Text style={styles.saveButtonText}>
                    {isSaving ? 'Saving...' : 'Save'}
                  </Text>
                </TouchableOpacity>
              </View>
            </LinearGradient>
          </TouchableOpacity>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '90%',
    paddingBottom: 40,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  closeButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
  },
  section: {
    marginBottom: Theme.spacing.md,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
  },
  switchLabelContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
  },
  switchLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.sm,
    opacity: 0.9,
  },
  timeInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingHorizontal: Theme.spacing.md,
    paddingVertical: Theme.spacing.md,
    gap: Theme.spacing.sm,
  },
  timeInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    padding: 0,
  },
  timeInputError: {
    borderColor: '#FF6B6B',
  },
  errorText: {
    fontSize: 12,
    color: '#FF6B6B',
    marginTop: 4,
  },
  noteContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Theme.spacing.sm,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.sm,
    marginBottom: Theme.spacing.sm,
  },
  noteText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    lineHeight: 18,
  },
  footer: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
  },
  saveButton: {
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.lg,
    paddingVertical: Theme.spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...Theme.shadows.button,
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
});

