import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, LayoutAnimation } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Button } from '../ui/Button';
import { TextInput } from '../ui/TextInput';
import { GarminAttribution, garminActivityLabel } from '../ui/GarminAttribution';
import { FatigueScale } from './FatigueScale';
import type { ActiveNiggle } from './AnatomicalBodyMap';
import { useLanguage } from '../../context/LanguageContext';
import { CARDIO_STRAIN_PARTS } from '../../domain/bodyMapLogic';
import { MuscleLoadActivity, MuscleShares, WINDOW_DAYS } from '../../domain/muscleLoad';
import { fatigueSources, muscleGroupForPart, partFatigue } from '../../domain/bodyPartStatus';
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
    if (!visible || !group || !fatiguePct) return null;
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
        <View className="pb-3 mb-3">
          <Text className="text-xs font-bold text-theme-muted">{t('bodyPartSheet.title')}</Text>
          <Text className="text-lg font-extrabold text-theme-text mt-0.5">{partName}</Text>
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* 1. Training fatigue: the colour on the map */}
        {fatiguePct !== null && (
          <View className="bg-theme-inset rounded-inset p-3.5 mb-3">
            <View className="flex-row items-center justify-between mb-2.5">
              <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider">
                {t('bodyPartSheet.trainingFatigue')}
              </Text>
              <GarminAttribution label={garminLabel} />
            </View>
            <FatigueScale pct={fatiguePct} />
            <Text className="text-xs text-theme-muted leading-relaxed mt-3">
              {fatiguePct > 0 ? t('bodyPartSheet.basedOn') : t('bodyPartSheet.noLoad')}
            </Text>
            {sourcesText ? <Text className="text-xs text-theme-text font-medium leading-relaxed mt-1">{sourcesText}</Text> : null}
          </View>
        )}

        {/* 2. Heart & recovery strain: what colours the chest and abs while it is raised */}
        {showCardio && cardioStrain && (
          <View className="rounded-inset p-3.5 mb-3 border" style={{ borderColor: `${cardioColor}55`, backgroundColor: `${cardioColor}14` }}>
            <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider mb-1.5">
              {t('bodyPartSheet.heartRecovery')}
            </Text>
            <Text className="text-sm font-extrabold mb-1" style={{ color: cardioColor }}>
              {cardioStrain.headline}
            </Text>
            <Text className="text-xs text-theme-muted leading-relaxed">{cardioStrain.description}</Text>
            {cardioStrain.actionAdvice ? (
              <Text className="text-xs text-theme-text font-medium leading-relaxed mt-1.5">{cardioStrain.actionAdvice}</Text>
            ) : null}
          </View>
        )}

        {/* 3. Active niggle, only when there is one */}
        {niggle && !expanded && (
          <View className="bg-theme-inset rounded-inset p-3.5 mb-3">
            <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider mb-2.5">
              {t('bodyPartSheet.niggle')}
            </Text>
            <View
              className="flex-row gap-1.5 mb-2"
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
            <Text className="text-sm font-bold" style={{ color: severityColor(niggleSev) }}>
              {niggleSevLabel}
            </Text>
            {niggle.notes ? <Text className="text-xs text-theme-muted leading-relaxed mt-1">{niggle.notes}</Text> : null}
          </View>
        )}

        {/* 4. Log or update a niggle: opens the form in this sheet */}
        {!expanded ? (
          <View className="gap-y-3 mt-1 mb-4">
            <Button
              label={niggle ? t('bodyPartSheet.updateNiggle') : t('bodyPartSheet.addNiggle')}
              onPress={openForm}
              variant={niggle ? 'outline' : 'primary'}
            />
            {niggle?.id != null ? (
              <Button
                label={t('progress.markResolved', 'Mark as Resolved')}
                onPress={() => onResolve(niggle.id as number | string)}
                variant="outline"
                className="border-semantic-success text-semantic-success"
              />
            ) : null}
          </View>
        ) : (
          <View className="mt-1">
            <Text className="text-xs font-bold text-theme-muted mb-2">{t('dashboard.severityRating', 'Severity Level')}</Text>
            <View className="flex-row justify-between mb-4">
              {[1, 2, 3, 4, 5].map((level) => (
                <TouchableOpacity
                  key={level}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setSeverity(level);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: severity === level }}
                  className={`w-12 h-12 rounded-xl items-center justify-center border ${
                    severity === level ? 'bg-theme-accent/15 border-theme-accent' : 'bg-theme-bg border-transparent'
                  }`}
                >
                  <Text className={`text-base font-extrabold ${severity === level ? 'text-theme-accent' : 'text-theme-text'}`}>
                    {level}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View className="flex-row justify-between mb-5 px-1">
              <Text className="text-xs text-theme-muted">{t('dashboard.gentleTwinge', '1: Gentle Twinge')}</Text>
              <Text className="text-xs text-theme-muted">{t('dashboard.modifiesGait', '3: Modifies Gait')}</Text>
              <Text className="text-xs text-theme-muted">{t('dashboard.cannotBearWeight', '5: Cannot Bear Weight')}</Text>
            </View>

            <Text className="text-xs font-bold text-theme-muted mb-2">{t('dashboard.notesOptional', 'Context & Pain Notes')}</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder={t('dashboard.nigglePlaceholder', 'e.g. Sharp pain when stepping off curb...')}
              multiline
              numberOfLines={3}
              className="bg-theme-bg text-theme-text rounded-xl p-3 text-sm mb-6"
              style={{ textAlignVertical: 'top', minHeight: 80 }}
            />

            <View className="gap-y-3 mb-4">
              <Button label={t('dashboard.saveIssue', 'Save Issue')} onPress={() => onSave(severity, notes)} />
              <Button label={t('common.cancel', 'Cancel')} onPress={closeForm} variant="neutral" />
            </View>
          </View>
        )}
      </ScrollView>
    </BottomSheetModal>
  );
}
