import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { TodayActionButton, TodayCloseButton, TodayIconButton } from '../home/today/TodayControls';
import { WorkoutStructureBar } from '../dashboard/WorkoutStructureBar';
import { useLanguage } from '../../context/LanguageContext';
import { getLocaleTag } from '../../locales/i18n';
import { ProposedWorkoutItem } from '../../types/chat';
import { PlannedWorkout } from '../../types/plan';
import { WorkoutStep } from '../../types/dashboard';
import { calculateWorkoutDurationMinutes, formatDuration } from '../../utils/format';
import { getSportArt, SPORT_ART_FOCUS } from '../../utils/sportIcons';
import { summarizeSteps } from '../../utils/stepSummary';

interface ChatWorkoutSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The sheet has closed: see BottomSheetModal's onHidden. */
  onHidden?: () => void;
  /** The workout the athlete tapped, as the chat has it. Null opens today's rest day. */
  workout: ProposedWorkoutItem | PlannedWorkout | null;
  /** That workout's row in the plan, when it is there: needed to edit it or invite someone. */
  planWorkout: PlannedWorkout | null;
  canEdit: boolean;
  onEdit: (planWorkout: PlannedWorkout) => void;
  onUpgrade: () => void;
  onInvite: (planWorkout: PlannedWorkout) => void;
  onViewPlan: () => void;
}

function parseSteps(w: any): WorkoutStep[] {
  if (Array.isArray(w?.steps) && w.steps.length) return w.steps;
  const raw = w?.steps_json;
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const isEasyStep = (s: WorkoutStep) => ['warmup', 'cooldown', 'recovery', 'rest'].includes(s.type);

/**
 * The distance of the main set in km, as the plan writes it: a 5k race of five 1 km steps
 * is 5.0 km. Warm-up, cool-down and recoveries count when they are in distance too, and are
 * left out when they are timed. Null when a main step is timed: a sum would come out short.
 */
function mainSetDistanceKm(steps: WorkoutStep[]): number | null {
  let km = 0;
  const walk = (list: WorkoutStep[], times: number): boolean =>
    list.every((s) => {
      if (s.type === 'repeat' && Array.isArray(s.steps)) return walk(s.steps, times * (Number(s.iterations) || 1));
      const v = Number(s.condition_value);
      if (v && s.condition_type === 'distance') km += (v / 1000) * times;
      else if (v && s.condition_type === 'distance_km') km += v * times;
      else return isEasyStep(s);
      return true;
    });
  return steps.length && walk(steps, 1) && km > 0 ? km : null;
}

/**
 * The sheet a workout in the coach chat opens (the designer's mockup): the sport's art, when
 * and what, duration / rooka / distance, the coach's note, the steps, then Edit, Invite and
 * View full plan. Edit and Invite need the workout's row in the plan; without one (the coach
 * changed the plan since) only View full plan is left. A rest day gets a moon instead of art.
 */
export function ChatWorkoutSheet({
  visible,
  onClose,
  onHidden,
  workout,
  planWorkout,
  canEdit,
  onEdit,
  onUpgrade,
  onInvite,
  onViewPlan,
}: ChatWorkoutSheetProps) {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { t, language } = useLanguage();

  const sport = workout?.sport || '';
  const isRest = !workout || sport.toLowerCase() === 'rest';
  const steps = useMemo(() => parseSteps(workout), [workout]);
  const minutes = workout && !isRest ? calculateWorkoutDurationMinutes(workout) : 0;
  const km = mainSetDistanceKm(steps);
  const points = Math.round(workout?.target_rooka || (workout as any)?.rookaPoints || 0);
  const parts = summarizeSteps(steps, sport, t).split(' · ').filter(Boolean);

  const dateLabel = workout?.date
    ? new Date(`${workout.date}T12:00:00`).toLocaleDateString(getLocaleTag(language), {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      })
    : t('common.today', 'Today');
  const sportLabel = sport ? t(`sports.${sport.toLowerCase()}`, sport) : t('activityDetail.workout');

  const stats = [
    minutes > 0 ? { value: formatDuration(minutes), label: t('chatCards.duration', 'Duration') } : null,
    points > 0 ? { value: `+${points}`, label: 'rooka' } : null,
    km ? { value: `${km.toFixed(1)} km`, label: t('chatCards.distance', 'Distance') } : null,
  ].filter(Boolean) as { value: string; label: string }[];

  // Light or dark glass under the close button, so it reads on any art.
  const chipFill = scheme === 'dark' ? 'rgba(15, 23, 42, 0.6)' : 'rgba(255, 255, 255, 0.8)';
  const divider = <View className="w-px bg-theme-border my-1" />;

  const viewPlanLink = (
    <TouchableOpacity onPress={onViewPlan} accessibilityRole="button" className="items-center py-3.5">
      <Text className="text-sm font-bold" style={{ color: theme.tint }}>
        {t('coach.viewFullPlan', 'View full plan')}
      </Text>
    </TouchableOpacity>
  );

  const header = isRest ? (
    <View className="flex-row items-center justify-between mb-2">
      <Text className="text-2xl font-extrabold text-theme-text">{t('common.restDay', 'Rest Day')}</Text>
      <TodayCloseButton onPress={onClose} label={t('common.close', 'Close')} />
    </View>
  ) : (
    <View className="mb-1">
      <View className="rounded-card overflow-hidden bg-theme-inset" style={{ aspectRatio: 2.6 }}>
        <Image
          source={getSportArt(sport, workout?.description, scheme)}
          contentFit="cover"
          contentPosition={SPORT_ART_FOCUS}
          transition={150}
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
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
    </View>
  );

  return (
    <BottomSheetModal visible={visible} onClose={onClose} onHidden={onHidden} showHandle header={header}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false} bounces={false}>
        {isRest ? (
          <View className="items-center pt-2">
            <View style={{ width: 64, height: 64, borderRadius: 32 }} className="bg-theme-inset items-center justify-center">
              <Ionicons name="moon" size={28} color={theme.textSecondary} />
            </View>
            <Text className="text-base text-theme-muted text-center mt-3 mb-5">
              {/* A rest day can be any day of the plan; only an empty pill is about today */}
              {workout ? t('dashboard.restDayDetails') : t('coach.noWorkoutScheduled', 'No structured workout scheduled for today.')}
            </Text>
            <TodayActionButton className="self-stretch" label={t('coach.viewFullPlan', 'View full plan')} icon="calendar-outline" onPress={onViewPlan} />
          </View>
        ) : (
          <View className="pt-3">
            <Text className="text-sm font-medium text-theme-muted">
              {dateLabel} · <Text className="font-bold">{sportLabel}</Text>
            </Text>
            <Text className="text-2xl font-extrabold text-theme-text mt-0.5">{workout?.description || sportLabel}</Text>

            {stats.length > 0 ? (
              <View className="flex-row items-stretch mt-4">
                {stats.map((s, i) => (
                  <React.Fragment key={s.label}>
                    {i > 0 ? divider : null}
                    <View className="flex-1 items-center">
                      <Text style={{ fontVariant: ['tabular-nums'] }} className="text-2xl font-extrabold text-theme-text" numberOfLines={1}>
                        {s.value}
                      </Text>
                      <Text className="text-sm font-medium text-theme-muted mt-0.5">{s.label}</Text>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            ) : null}

            {workout?.details ? (
              <Text className="text-base text-theme-text leading-6 mt-4">{workout.details}</Text>
            ) : null}

            {steps.length > 0 ? (
              <View className="mt-5">
                <Text className="text-xs font-semibold text-theme-muted uppercase tracking-wider mb-2">
                  {t('coach.workoutStructure', 'Workout structure')}
                </Text>
                <WorkoutStructureBar steps={steps} sport={sport} className="my-0" />
                {parts.length > 0 && parts.length <= 3 ? (
                  <View className="flex-row items-stretch mt-3">
                    {parts.map((p, i) => (
                      <React.Fragment key={`${i}-${p}`}>
                        {i > 0 ? divider : null}
                        <Text className="flex-1 text-sm font-semibold text-theme-text text-center px-1">{p}</Text>
                      </React.Fragment>
                    ))}
                  </View>
                ) : parts.length > 3 ? (
                  <Text className="text-sm font-semibold text-theme-text mt-3">{parts.join('\u00A0· ')}</Text>
                ) : null}
              </View>
            ) : null}

            <View className="mt-6">
              {planWorkout ? (
                <>
                  <View className="flex-row items-center gap-2">
                    <TodayActionButton
                      className="flex-1"
                      label={t('dashboard.weekEditWorkout', 'Edit workout')}
                      // A lock without rooka+, as on the Week page.
                      icon={canEdit ? 'create-outline' : 'lock-closed-outline'}
                      onPress={() => (canEdit ? onEdit(planWorkout) : onUpgrade())}
                    />
                    <TodayIconButton icon="person-add-outline" label={t('common.invite', 'Invite')} onPress={() => onInvite(planWorkout)} />
                  </View>
                  {viewPlanLink}
                </>
              ) : (
                <TodayActionButton label={t('coach.viewFullPlan', 'View full plan')} icon="calendar-outline" onPress={onViewPlan} />
              )}
            </View>
          </View>
        )}
      </ScrollView>
    </BottomSheetModal>
  );
}
