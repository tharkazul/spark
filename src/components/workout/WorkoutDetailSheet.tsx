import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';

import { SemanticColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useAthleteZones } from '../../hooks/useAthleteZones';
import { getLocaleTag } from '../../locales/i18n';
import type { Activity } from '../../types/activity';
import type { WorkoutStep } from '../../types/plan';
import { getCoachAvatarSource, getCoachDisplayName } from '../../utils/avatarUtils';
import { formatDuration } from '../../utils/format';
import { getSportArt, SPORT_ART_FOCUS } from '../../utils/sportIcons';
import {
  basisLines,
  isTimeEstimated,
  needsZones,
  ownRanges,
  plannedMetres,
  sessionIntensity,
  swimGear,
} from '../../utils/workoutOverview';
import { MatchedActualStrip } from '../dashboard/ActualActivityStrip';
import { WorkoutIntensityChart } from '../dashboard/WorkoutIntensityChart';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { ExerciseInfoContext, ExerciseInfoView } from './ExerciseInfoSheet';
import { StepTag, WorkoutStepList } from './WorkoutStepList';

/** A workout to read, whichever screen it comes from. */
export interface WorkoutDetail {
  sport: string;
  title: string;
  /** YYYY-MM-DD */
  date?: string;
  minutes: number;
  points: number;
  steps: WorkoutStep[];
  note?: string;
  /** The coach wrote it: the note gets their photo and name. */
  byCoach: boolean;
  isCompleted?: boolean;
  matchedActivity?: Activity;
}

/** Where the numbers live in Profile: zones under Training, threshold pace and CSS under Coach. */
export type ZoneSettingsTab = 'training' | 'coach';

interface WorkoutDetailSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The sheet has closed: see BottomSheetModal's onHidden. */
  onHidden?: () => void;
  workout: WorkoutDetail | null;
  /** The buttons under the page. They stay in view while the steps scroll. */
  actions: React.ReactNode;
  onOpenActivity?: (activity: Activity) => void;
  onWhy?: () => void;
  /** Opens the zone settings, from the line that says what the ranges rest on. */
  onOpenZones?: (subtab: ZoneSettingsTab) => void;
}

/**
 * A workout to read: art, when and what, the numbers it has, the coach's note, the intensity
 * chart that stays in view, and the steps in sections. The Week and Today pages and the coach
 * chat all open this one; editing happens in AddWorkoutModal.
 */
export function WorkoutDetailSheet({
  visible,
  onClose,
  onHidden,
  workout,
  actions,
  onOpenActivity,
  onWhy,
  onOpenZones,
}: WorkoutDetailSheetProps) {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { t, language } = useLanguage();
  const { user } = useUser();
  // An exercise's info page takes the workout's place in this sheet. Kept with its workout,
  // so opening another one starts on the workout again.
  const [info, setInfo] = useState<{ workout: WorkoutDetail; name: string } | null>(null);
  const infoName = visible && workout && info?.workout === workout ? info.name : null;
  const showInfo = useCallback((name: string) => workout && setInfo({ workout, name }), [workout]);

  const steps = useMemo(() => workout?.steps ?? [], [workout]);
  const sport = workout?.sport || '';
  const zones = useAthleteZones(sport, visible && needsZones(steps));
  const ranges = useMemo(() => ownRanges(zones), [zones]);

  if (!workout) return null;

  const sportLabel = sport ? t(`sports.${sport.toLowerCase()}`, sport) : t('activityDetail.workout');
  const dateLabel = workout.date
    ? new Date(`${workout.date}T12:00:00`).toLocaleDateString(getLocaleTag(language), { weekday: 'short', day: 'numeric', month: 'short' })
    : t('common.today', 'Today');
  const metres = plannedMetres(steps, sport);
  const swim = sport.toUpperCase() === 'SWIM';
  const intensity = sessionIntensity(steps, sport, zones);
  const about = steps.length > 0 && isTimeEstimated(steps) ? '≈ ' : '';
  const stats = [
    workout.minutes > 0 ? { value: `${about}${formatDuration(workout.minutes)}`, label: t('chatCards.duration', 'Duration') } : null,
    metres
      ? { value: swim ? `${Math.round(metres)} m` : `${+(metres / 1000).toFixed(1)} km`, label: t('chatCards.distance', 'Distance') }
      : null,
    workout.points > 0 ? { value: `+${workout.points}`, label: 'rooka' } : null,
    intensity ? { value: t(`workoutDetail.${intensity}`), label: t('workoutDetail.intensity') } : null,
  ].filter(Boolean) as { value: string; label: string }[];
  const gear = swimGear(steps, workout.note, sport);
  const basis = basisLines(steps, zones);
  const settingsTab = basis.every((b) => b.key === 'basisCss' || b.key === 'basisThresholdPace') ? 'coach' : 'training';
  const chipFill = scheme === 'dark' ? 'rgba(15, 23, 42, 0.6)' : 'rgba(255, 255, 255, 0.8)';

  const overview = (
    <View>
      <View className="rounded-card overflow-hidden bg-theme-inset" style={{ aspectRatio: 2.6 }}>
        <Image
          source={getSportArt(sport, workout.title, scheme)}
          contentFit="cover"
          contentPosition={SPORT_ART_FOCUS}
          transition={150}
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
        {workout.isCompleted ? (
          <View
            className="absolute top-3 left-3 flex-row items-center gap-1 px-2.5 py-1 rounded-full"
            style={{ backgroundColor: SemanticColors.success.main }}
          >
            <Ionicons name="checkmark-circle" size={13} color="#FFFFFF" />
            <Text className="text-xs font-extrabold text-white">{t('common.done', 'Done')}</Text>
          </View>
        ) : null}
      </View>
      <Pressable
        onPress={onClose}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t('common.close', 'Close')}
        style={{ position: 'absolute', top: 8, right: 8, width: 36, height: 36, borderRadius: 18, backgroundColor: chipFill }}
        className="items-center justify-center"
      >
        <Ionicons name="close" size={20} color={theme.text} />
      </Pressable>

      <Text className="text-sm font-medium text-theme-muted mt-3">
        {dateLabel} · <Text className="font-bold">{sportLabel}</Text>
      </Text>
      <Text accessibilityRole="header" className="text-2xl font-extrabold text-theme-text mt-0.5">
        {workout.title || sportLabel}
      </Text>

      {stats.length > 0 ? (
        <View className="flex-row items-stretch mt-4">
          {stats.map((s, i) => (
            <React.Fragment key={s.label}>
              {i > 0 ? <View className="w-px bg-theme-border my-1" /> : null}
              <View accessible className="flex-1 items-center px-1">
                <Text
                  style={{ fontVariant: ['tabular-nums'] }}
                  className="text-xl font-extrabold text-theme-text"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {s.value}
                </Text>
                <Text className="text-sm font-medium text-theme-muted mt-0.5" numberOfLines={1}>
                  {s.label}
                </Text>
              </View>
            </React.Fragment>
          ))}
        </View>
      ) : null}

      {workout.matchedActivity ? (
        <View className="mt-4">
          <MatchedActualStrip activity={workout.matchedActivity} onPress={onOpenActivity} />
        </View>
      ) : null}

      {gear.length > 0 ? (
        <View className="flex-row flex-wrap items-center gap-2 mt-4">
          <Text className="text-sm font-bold text-theme-muted">{t('workoutDetail.bring')}</Text>
          {gear.map((g) => (
            <StepTag key={g} label={t(`workoutDetail.gear_${g}`)} icon="bag-handle-outline" />
          ))}
        </View>
      ) : null}

      {workout.note ? (
        workout.byCoach ? (
          <View className="flex-row items-start gap-3 mt-4">
            <Image
              source={getCoachAvatarSource(user?.coach_tone, undefined, user)}
              style={{ width: 36, height: 36, borderRadius: 18 }}
              contentFit="cover"
              accessible={false}
            />
            <View className="flex-1">
              <Text className="text-sm font-bold text-theme-text">{getCoachDisplayName(user)}</Text>
              <Text className="text-base text-theme-text leading-6 mt-0.5">{workout.note}</Text>
            </View>
          </View>
        ) : (
          <Text className="text-base text-theme-text leading-6 mt-4">{workout.note}</Text>
        )
      ) : null}

      {onWhy ? (
        <TouchableOpacity onPress={onWhy} accessibilityRole="button" className="flex-row items-center gap-1 py-3 self-start">
          <Text className="text-sm font-bold" style={{ color: theme.tint }}>
            {t('whyWorkout.titleShort')}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={theme.tint} />
        </TouchableOpacity>
      ) : (
        <View className="h-4" />
      )}
    </View>
  );

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      onHidden={onHidden}
      onBack={infoName ? () => setInfo(null) : undefined}
      showHandle
      header={
        infoName ? (
          <TouchableOpacity
            onPress={() => setInfo(null)}
            hitSlop={8}
            accessibilityRole="button"
            className="flex-row items-center gap-1 pb-3 self-start"
          >
            <Ionicons name="chevron-back" size={20} color={theme.tint} />
            <Text numberOfLines={1} className="text-sm font-bold text-theme-accent max-w-[280px]">
              {workout.title || sportLabel}
            </Text>
          </TouchableOpacity>
        ) : undefined
      }
    >
      {infoName ? (
        <View style={{ height: 560, flexShrink: 1 }}>
          <ExerciseInfoView exerciseName={infoName} sport={sport} />
        </View>
      ) : null}
      {/* Hidden, not removed, behind an exercise's page: the athlete comes back to the same step. */}
      <View style={{ flexShrink: 1, display: infoName ? 'none' : 'flex' }}>
        <ExerciseInfoContext.Provider value={showInfo}>
          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1 }}
            showsVerticalScrollIndicator={false}
            bounces={false}
            stickyHeaderIndices={steps.length > 0 ? [1] : undefined}
          >
            {overview}
            {steps.length > 0 ? (
              // Solid, so the steps don't show through while they pass under it. The border is its
              // edge where the sheet itself has the same colour (Android, iOS without glass).
              // The sticky wrapper takes over this view's own style, so the look is on the one inside.
              <View>
                <View style={{ backgroundColor: theme.card }} className="px-3 pt-3 pb-2 rounded-inset border border-theme-border">
                  <WorkoutIntensityChart steps={steps} sport={sport} size="pinned" />
                </View>
              </View>
            ) : (
              <Text className="text-base text-theme-muted mb-4">
                {t('addWorkoutExtra.noStepsPlanned', { minutes: workout.minutes })}
              </Text>
            )}
            {steps.length > 0 ? (
              <View className="pt-4">
                <WorkoutStepList steps={steps} sport={sport} ranges={ranges} zones={zones} />
                {basis.length > 0 ? (
                  <View className="mb-3">
                    {basis.map((b) => (
                      <Text key={b.key} className="text-sm text-theme-muted">
                        {t(`workoutDetail.${b.key}`, { value: b.value ?? '' })}
                      </Text>
                    ))}
                    {onOpenZones ? (
                      <TouchableOpacity onPress={() => onOpenZones(settingsTab)} hitSlop={8} accessibilityRole="button" className="self-start py-1.5">
                        <Text className="text-sm font-bold" style={{ color: theme.tint }}>
                          {t('workoutDetail.changeZones')}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
        </ExerciseInfoContext.Provider>
        <View className="pt-3">{actions}</View>
      </View>
    </BottomSheetModal>
  );
}
