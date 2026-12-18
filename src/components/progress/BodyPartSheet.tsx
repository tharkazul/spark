import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, LayoutAnimation, TextInput } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { GarminAttribution, garminActivityLabel } from '../ui/GarminAttribution';
import { TodayActionButton, TodayCloseButton } from '../home/today/TodayControls';
import { FatigueScale } from './FatigueScale';
import { SemanticColors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ActiveNiggle } from './AnatomicalBodyMap';
import { useLanguage } from '../../context/LanguageContext';
import { CARDIO_STRAIN_PARTS } from '../../domain/bodyMapLogic';
import { MuscleLoadActivity, MuscleShares, WINDOW_DAYS } from '../../domain/muscleLoad';
import { fatigueBand, fatigueSources, muscleGroupForPart, partFatigue } from '../../domain/bodyPartStatus';
import type { CardiovascularStrainResult } from '../../services/appleHealthService';

type SheetActivity = MuscleLoadActivity & { garmin_attribution?: string | null };

export interface BodyPartSheetProps {
  visible: boolean;
  onClose: () => void;
  partId: string;
  partName: string;
  /** The same scores the map is coloured with. */
  fatigueScores: MuscleShares;
  activities: SheetActivity[];
  cardioStrain: CardiovascularStrainResult | null;
  /** The active niggle on this part, if any. */
  niggle: ActiveNiggle | null;
  onSave: (severity: number, notes: string) => void;
  onResolve: (id: number | string) => void;
}

/** Same colours as the niggle rings on the map. */
const severityColor = (sev: number) => (sev >= 4 ? '#EF4444' : sev >= 2 ? '#F97316' : '#F59E0B');

/** A section title in the Today screen's style: sentence case, not a small capitals label. */
function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View className="flex-row items-center justify-between mb-3">
      <Text className="text-base font-extrabold text-theme-text">{children}</Text>
      {right}
    </View>
  );
}

/**
 * Tapping a body part (ROO-31): first what the map's colour means for this part (training
 * fatigue, heart & recovery strain on the chest, an active niggle), then "Add niggle" opens
 * the logging form in the same sheet.
 */
export function BodyPartSheet({
  visible,
  onClose,
  partId,
  partName,
  fatigueScores,
  activities,
  cardioStrain,
  niggle,
  onSave,
  onResolve,
}: BodyPartSheetProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const reducedMotion = useReducedMotion();

  const [expanded, setExpanded] = useState(false);
  const [severity, setSeverity] = useState(1);
  const [notes, setNotes] = useState('');

  // Every opening starts on the info view, with the form holding the current niggle (if any).
  // Reset while rendering when the sheet opens, rather than in an effect after it.
  const openedFor = visible ? partId : null;
  const [lastOpenedFor, setLastOpenedFor] = useState<string | null>(null);
  if (openedFor !== lastOpenedFor) {
    setLastOpenedFor(openedFor);
    if (openedFor) {
      setExpanded(false);
      setSeverity(niggle ? Math.max(1, Math.min(5, Number(niggle.severity) || 1)) : 1);
      setNotes(niggle?.notes || '');
    }
  }

  const fatiguePct = partFatigue(partId, fatigueScores);
  const group = muscleGroupForPart(partId);

  const sourcesText = useMemo(() => {
    // A fresh part has nothing to explain: "Mostly from your race" under a green 6% reads as if the race loaded it.
    if (!visible || !group || !fatiguePct || fatigueBand(fatiguePct) === 'fresh') return null;
    const when = (days: number) =>
      days === 0 ? t('bodyPartSheet.today') : days === 1 ? t('bodyPartSheet.yesterday') : t('bodyPartSheet.daysAgo', { count: days });
    const top = fatigueSources(activities, group).slice(0, 2);
    if (!top.length) return null;
    const sessions = top
      .map((s) => `${s.activity.name || s.activity.sport_type || t('bodyPartSheet.session')} (${when(s.daysAgo)})`)
      .join(' · ');
    return t('bodyPartSheet.mostlyFrom', { sessions });
  }, [visible, group, fatiguePct, activities, t]);

  const garminLabel = useMemo(() => (visible ? garminActivityLabel(activities, WINDOW_DAYS) : null), [visible, activities]);

  const showCardio = Boolean(cardioStrain && cardioStrain.strainLevel !== 'none' && CARDIO_STRAIN_PARTS.includes(partId));
  const cardioColor = cardioStrain?.strainLevel === 'high' ? '#EF4444' : cardioStrain?.strainLevel === 'elevated' ? '#F59E0B' : '#EAB308';

  const openForm = () => {
    Haptics.selectionAsync();
    if (!reducedMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded(true);
  };
  const closeForm = () => {
    if (!reducedMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded(false);
  };

  const niggleSev = niggle ? Math.max(1, Math.min(5, Number(niggle.severity) || 1)) : 0;
  const niggleSevLabel =
    niggleSev >= 4
      ? t('niggleAdjust.severitySevere', { level: niggleSev })
      : niggleSev >= 2
      ? t('niggleAdjust.severityModerate', { level: niggleSev })
      : t('niggleAdjust.severityTwinge');

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      showHandle
      header={
        <View className="flex-row items-start justify-between pb-4">
          <View className="flex-1 pr-3">
            <Text className="text-sm font-semibold text-theme-muted">{t('bodyPartSheet.title')}</Text>
            <Text className="text-2xl font-extrabold text-theme-text mt-0.5" numberOfLines={2}>
              {partName}
            </Text>
          </View>
          <TodayCloseButton onPress={onClose} label={t('common.close', 'Close')} />
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* 1. Training fatigue: the colour on the map */}
        {fatiguePct !== null && (
          <View className="bg-theme-inset rounded-tile p-4 mb-3">
            <SectionTitle right={<GarminAttribution label={garminLabel} />}>{t('bodyPartSheet.trainingFatigue')}</SectionTitle>
            <FatigueScale pct={fatiguePct} />
            <Text className="text-sm text-theme-muted leading-relaxed mt-3">
              {fatiguePct > 0 ? t('bodyPartSheet.basedOn') : t('bodyPartSheet.noLoad')}
            </Text>
            {sourcesText ? <Text className="text-sm text-theme-text font-semibold leading-relaxed mt-1.5">{sourcesText}</Text> : null}
          </View>
        )}

        {/* 2. Heart & recovery strain: what colours the chest and abs while it is raised */}
        {showCardio && cardioStrain && (
          <View className="rounded-tile p-4 mb-3 border" style={{ borderColor: `${cardioColor}55`, backgroundColor: `${cardioColor}14` }}>
            <SectionTitle>{t('bodyPartSheet.heartRecovery')}</SectionTitle>
            <Text className="text-lg font-extrabold mb-1" style={{ color: cardioColor }}>
              {cardioStrain.headline}
            </Text>
            <Text className="text-sm text-theme-muted leading-relaxed">{cardioStrain.description}</Text>
            {cardioStrain.actionAdvice ? (
              <Text className="text-sm text-theme-text font-semibold leading-relaxed mt-1.5">{cardioStrain.actionAdvice}</Text>
            ) : null}
          </View>
        )}

        {/* 3. Active niggle, only when there is one */}
        {niggle && !expanded && (
          <View className="bg-theme-inset rounded-tile p-4 mb-3">
            <SectionTitle>{t('bodyPartSheet.niggle')}</SectionTitle>
            <View
              className="flex-row gap-1.5 mb-2.5"
              accessible
              accessibilityLabel={`${t('bodyPartSheet.niggle')}: ${niggleSevLabel}`}
            >
              {[1, 2, 3, 4, 5].map((level) => (
                <View
                  key={level}
                  className="flex-1 h-2 rounded-full"
                  style={{ backgroundColor: level <= niggleSev ? severityColor(niggleSev) : 'rgba(148, 163, 184, 0.25)' }}
                />
              ))}
            </View>
            <Text className="text-lg font-extrabold" style={{ color: severityColor(niggleSev) }}>
              {niggleSevLabel}
            </Text>
            {niggle.notes ? <Text className="text-sm text-theme-muted leading-relaxed mt-1">{niggle.notes}</Text> : null}
          </View>
        )}

        {/* 4. Log or update a niggle: opens the form in this sheet */}
        {!expanded ? (
          <View className="gap-y-2.5 mt-1 mb-4">
            <TodayActionButton
              label={niggle ? t('bodyPartSheet.updateNiggle') : t('bodyPartSheet.addNiggle')}
              icon={niggle ? 'create-outline' : 'add-circle-outline'}
              onPress={openForm}
            />
            {niggle?.id != null ? (
              <TodayActionButton
                secondary
                label={t('progress.markResolved', 'Mark as Resolved')}
                icon="checkmark-circle-outline"
                iconColor={SemanticColors.success.main}
                onPress={() => onResolve(niggle.id as number | string)}
              />
            ) : null}
          </View>
        ) : (
          <View className="mt-2">
            <SectionTitle>{t('dashboard.severityRating', 'Severity Level')}</SectionTitle>
            <View className="flex-row gap-2 mb-2">
              {[1, 2, 3, 4, 5].map((level) => {
                const selected = severity === level;
                const color = severityColor(level);
                return (
                  <TouchableOpacity
                    key={level}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setSeverity(level);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    className={`flex-1 h-12 rounded-control items-center justify-center border ${selected ? '' : 'bg-theme-inset border-transparent'}`}
                    style={selected ? { backgroundColor: `${color}26`, borderColor: color } : undefined}
                  >
                    <Text className="text-lg font-extrabold" style={{ color: selected ? color : theme.text }}>
                      {level}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View className="flex-row justify-between mb-5">
              <Text className="text-xs text-theme-muted">{t('dashboard.gentleTwinge', '1: Gentle Twinge')}</Text>
              <Text className="text-xs text-theme-muted">{t('dashboard.modifiesGait', '3: Modifies Gait')}</Text>
              <Text className="text-xs text-theme-muted">{t('dashboard.cannotBearWeight', '5: Cannot Bear Weight')}</Text>
            </View>

            <SectionTitle>{t('dashboard.notesOptional', 'Context & Pain Notes')}</SectionTitle>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder={t('dashboard.nigglePlaceholder', 'e.g. Sharp pain when stepping off curb...')}
              placeholderTextColor={theme.textSecondary}
              multiline
              numberOfLines={3}
              className="bg-theme-inset text-theme-text rounded-control px-4 py-3 text-base mb-5"
              style={{ textAlignVertical: 'top', minHeight: 96 }}
            />

            <View className="gap-y-2.5 mb-4">
              <TodayActionButton label={t('dashboard.saveIssue', 'Save Issue')} icon="checkmark" onPress={() => onSave(severity, notes)} />
              <TodayActionButton secondary label={t('common.cancel', 'Cancel')} icon="close" onPress={closeForm} />
            </View>
          </View>
        )}
      </ScrollView>
    </BottomSheetModal>
  );
}
