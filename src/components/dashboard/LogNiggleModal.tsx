import { SheetSurface, SHEET_BACKDROP } from '@/components/ui/SheetSurface';
import { SheetGrabber } from '@/components/ui/SheetGrabber';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSheetPresentation } from '../../hooks/use-sheet-presentation';
import { useHealth } from '../../context/HealthStore';
import { getBodyPartLabel } from '../progress/AnatomicalBodyMap';
import { Button } from '../ui/Button';
import { ScalePressable } from '../ui/ScalePressable';
import { TextInput } from '../ui/TextInput';
import { useLanguage } from '../../context/LanguageContext';
import { inferBodyPartFromText } from '../../domain/niggleTextInference';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

interface LogNiggleModalProps {
  visible: boolean;
  onClose: () => void;
  onSendToCoach: (description: string, severity: number, bodyPartId?: string, bodyPartName?: string) => void;
}

interface BodyRegion {
  key: string;
  name: string;
  isBilateral: boolean;
  /** Canonical suffix format ('part_side') vs legacy prefix ('side_part') */
  suffixSide?: boolean;
}

const BODY_REGIONS: BodyRegion[] = [
  { key: 'heel', name: 'Heel & Achilles', isBilateral: true, suffixSide: true },
  { key: 'foot', name: 'Foot & Ankle', isBilateral: true, suffixSide: true },
  { key: 'shin', name: 'Shin', isBilateral: true, suffixSide: true },
  { key: 'calves', name: 'Calf', isBilateral: true, suffixSide: true },
  { key: 'knee', name: 'Knee', isBilateral: true, suffixSide: true },
  { key: 'it_band', name: 'IT Band', isBilateral: true, suffixSide: true },
  { key: 'hamstrings', name: 'Hamstring', isBilateral: true, suffixSide: true },
  { key: 'quads', name: 'Quadricep', isBilateral: true, suffixSide: true },
  { key: 'adductors', name: 'Groin & Inner Thigh', isBilateral: true, suffixSide: true },
  { key: 'hips', name: 'Hip Flexor', isBilateral: true, suffixSide: true },
  { key: 'glutes', name: 'Glute', isBilateral: true, suffixSide: true },
  { key: 'lower_back', name: 'Lower Back', isBilateral: false },
  { key: 'upper_back', name: 'Upper Back', isBilateral: false },
  { key: 'shoulder', name: 'Shoulder', isBilateral: true, suffixSide: true },
  { key: 'arm', name: 'Arm & Elbow', isBilateral: true },
  { key: 'core', name: 'Core & Abdominals', isBilateral: false },
  { key: 'head_neck', name: 'Head & Neck', isBilateral: false },
];

export function LogNiggleModal({
  visible,
  onClose,
  onSendToCoach,
}: LogNiggleModalProps) {
  const { t } = useLanguage();
  const { saveNiggle } = useHealth();
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<number>(3); // 1-10
  const [selectedBaseKey, setSelectedBaseKey] = useState<string>('heel');
  const [selectedSide, setSelectedSide] = useState<'left' | 'right'>('left');
  const [isManuallySelected, setIsManuallySelected] = useState<boolean>(false);

  const { showModal, slideAnim, backdropOpacity, panHandlers, onSheetLayout } = useSheetPresentation(visible, onClose);

  useEffect(() => {
    if (!visible) return;
    setIsManuallySelected(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const handleDescriptionChange = (text: string) => {
    setDescription(text);
    if (!isManuallySelected && text.trim().length > 2) {
      const inferred = inferBodyPartFromText(text);
      setSelectedBaseKey(inferred.baseKey);
      setSelectedSide(inferred.side);
    }
  };

  const getFullBodyPartId = (baseKey: string, side: 'left' | 'right'): string => {
    const region = BODY_REGIONS.find((r) => r.key === baseKey);
    if (region?.isBilateral) {
      return region.suffixSide ? `${baseKey}_${side}` : `${side}_${baseKey}`;
    }
    return baseKey;
  };

  const currentBodyPartId = getFullBodyPartId(selectedBaseKey, selectedSide);
  const currentDisplayName = getBodyPartLabel(currentBodyPartId);
  const currentRegion = BODY_REGIONS.find((r) => r.key === selectedBaseKey);

  const handleSend = async () => {
    if (!description.trim()) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    // Map 1-10 severity to 1-5 scale for health store & anatomical mannequin
    const healthSeverity = Math.max(1, Math.min(5, Math.ceil(severity / 2)));

    // 1. Immediately save to HealthStore so the Health Tracker / Heatmap is updated
    await saveNiggle({
      body_part: currentBodyPartId,
      severity: healthSeverity,
      notes: description.trim(),
    });

    // 2. Notify Coach
    onSendToCoach(description.trim(), severity, currentBodyPartId, currentDisplayName);

    setDescription('');
    setIsManuallySelected(false);
    onClose();
  };

  const getSeverityBadge = (level: number) => {
    if (level <= 3) return { label: t('dashboard.mildStiffness', 'Mild / Stiffness'), color: 'text-semantic-success', bg: 'bg-semantic-success/15' };
    if (level <= 6) return { label: t('dashboard.moderateDiscomfort', 'Moderate Discomfort'), color: 'text-semantic-warning', bg: 'bg-semantic-warning/15' };
    return { label: t('dashboard.severePain', 'Severe Pain / Injury'), color: 'text-semantic-error', bg: 'bg-semantic-error/15' };
  };

  const badge = getSeverityBadge(severity);

  if (!showModal) return null;

  return (
    <Modal
      visible={showModal}
      transparent
      animationType="none"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end', position: 'relative' }} onLayout={onSheetLayout}>
          {/* Static Fullscreen Backdrop: Fades In Simultaneously */}
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: SHEET_BACKDROP, opacity: backdropOpacity },
            ]}
          >
            <TouchableOpacity
              activeOpacity={1}
              onPress={onClose}
              style={{ flex: 1 }}
            />
          </Animated.View>

          {/* Bottom Sheet Modal Container */}
          <SheetSurface
            style={{ transform: [{ translateY: slideAnim }] }}
            padBottom={20}
            className="px-6 pt-3 flex-col max-h-[90%]"
          >
            {/* Draggable Header Region */}
            <View {...panHandlers} className="self-stretch">
              <View className="items-center justify-center py-3 -mt-3 self-stretch">
                <SheetGrabber />
              </View>

              {/* Header */}
              <View className="flex-row items-center justify-between pb-3 mb-2 border-b border-theme-border/50">
                <View className="flex-row items-center gap-2.5">
                  <View className="w-9 h-9 rounded-xl bg-semantic-error/15 items-center justify-center">
                    <Ionicons name="bandage-outline" size={18} color="#F43F5E" />
                  </View>
                  <View>
                    <Text className="text-lg font-bold text-theme-text">{t('dashboard.reportInjuryTitle', 'Report Injury / Niggle')}</Text>
                    <Text className="text-xs text-theme-muted font-rajdhani">{t('dashboard.injuryTrackerAlert', 'Records to Health Tracker & alerts rooka Coach')}</Text>
                  </View>
                </View>
                <ScalePressable
                  onPress={onClose}
                  activeScale={0.9}
                  haptic="light"
                  className="w-8 h-8 rounded-full bg-theme-bg items-center justify-center"
                >
                  <Ionicons name="close" size={18} color="#8E9BA4" />
                </ScalePressable>
              </View>
            </View>

            {/* Scrollable Form Content */}
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 10 }}
            >
              {/* Description Text Input */}
              <View className="mb-3.5">
                <Text className="text-xs font-bold text-theme-muted mb-1.5">
                  {t('dashboard.whatHurtsPlaceholder', 'What hurts or feels tight?')}
                </Text>
                <TextInput
                  value={description}
                  onChangeText={handleDescriptionChange}
                  placeholder={t('dashboard.whatHurtsPlaceholder', 'e.g. My heel hurts, achilles tightness after run...')}
                  multiline
                  numberOfLines={2}
                  style={{ height: 60, textAlignVertical: 'top' }}
                />
              </View>

              {/* Body Part Selection */}
              <View className="mb-3.5">
                <View className="flex-row justify-between items-center mb-1.5">
                  <Text className="text-xs font-bold text-theme-muted">
                    {t('dashboard.affectedArea', 'Affected Area:')} <Text className="text-theme-accent font-extrabold">{currentDisplayName}</Text>
                  </Text>
                  {currentRegion?.isBilateral && (
                    <View className="flex-row bg-theme-bg rounded-lg p-0.5 border border-theme-border/60">
                      <ScalePressable
                        onPress={() => {
                          setSelectedSide('left');
                          setIsManuallySelected(true);
                        }}
                        activeScale={0.94}
                        haptic="selection"
                        className={`px-2.5 py-0.5 rounded-md ${selectedSide === 'left' ? 'bg-theme-card dark:bg-theme-border' : ''}`}
                      >
                        <Text className={`text-xs font-bold ${selectedSide === 'left' ? 'text-theme-text' : 'text-theme-muted'}`}>{t('common.left', 'Left')}</Text>
                      </ScalePressable>
                      <ScalePressable
                        onPress={() => {
                          setSelectedSide('right');
                          setIsManuallySelected(true);
                        }}
                        activeScale={0.94}
                        haptic="selection"
                        className={`px-2.5 py-0.5 rounded-md ${selectedSide === 'right' ? 'bg-theme-card dark:bg-theme-border' : ''}`}
                      >
                        <Text className={`text-xs font-bold ${selectedSide === 'right' ? 'text-theme-text' : 'text-theme-muted'}`}>{t('common.right', 'Right')}</Text>
                      </ScalePressable>
                    </View>
                  )}
                </View>

                {/* Horizontal Scroll of Body Regions */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                >
                  {BODY_REGIONS.map((region) => {
                    const isSelected = selectedBaseKey === region.key;
                    return (
                      <ScalePressable
                        key={region.key}
                        onPress={() => {
                          setSelectedBaseKey(region.key);
                          setIsManuallySelected(true);
                        }}
                        activeScale={0.94}
                        haptic="selection"
                        className={`px-3 py-1.5 rounded-xl border ${isSelected
                            ? 'bg-semantic-error/15 border-semantic-error'
                            : 'bg-theme-bg border-theme-border/60'
                          }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${isSelected ? 'text-semantic-error font-bold' : 'text-theme-text'
                            }`}
                        >
                          {region.name}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </ScrollView>
              </View>

              {/* 1-10 Severity Rating Row */}
              <View className="mb-2">
                <View className="flex-row justify-between items-center mb-2">
                  <Text className="text-xs font-bold text-theme-muted">
                    {t('dashboard.severityRatingWithScore', { severity })}
                  </Text>
                  <View className={`px-2.5 py-0.5 rounded-full ${badge.bg}`}>
                    <Text className={`text-xs font-extrabold ${badge.color}`}>{badge.label}</Text>
                  </View>
                </View>

                {/* 1-10 Rating Buttons Row */}
                <View className="flex-row justify-between gap-1">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => {
                    const isSelected = severity === num;
                    return (
                      <ScalePressable
                        key={num}
                        onPress={() => setSeverity(num)}
                        activeScale={0.88}
                        haptic="selection"
                        className={`flex-1 py-2 rounded-xl items-center justify-center ${isSelected
                            ? num <= 3
                              ? 'bg-semantic-success'
                              : num <= 6
                                ? 'bg-semantic-warning'
                                : 'bg-semantic-error'
                            : 'bg-theme-bg'
                          }`}
                      >
                        <Text
                          className={`text-xs font-mono font-extrabold ${isSelected ? 'text-white' : 'text-theme-text'
                            }`}
                        >
                          {num}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </View>
              </View>
            </ScrollView>

            {/* Pinned Action Buttons at Bottom */}
            <View className="flex-row gap-3 pt-3 border border-theme-border/30">
              <View className="flex-1">
                <Button label={t('common.cancel', 'Cancel')} variant="neutral" onPress={onClose} />
              </View>
              <View className="flex-1">
                <Button
                  label={t('common.save', 'Save')}
                  variant="primary"
                  onPress={handleSend}
                  disabled={!description.trim()}
                />
              </View>
            </View>
          </SheetSurface>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
