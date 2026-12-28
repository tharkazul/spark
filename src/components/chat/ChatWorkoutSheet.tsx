import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { TodayActionButton, TodayIconButton } from '../home/today/TodayControls';
import { WorkoutDetail, WorkoutDetailSheet, ZoneSettingsTab } from '../workout/WorkoutDetailSheet';
import { useLanguage } from '../../context/LanguageContext';
import { getLocaleTag } from '../../locales/i18n';
import { ProposedWorkoutItem } from '../../types/chat';
import { PlannedWorkout, WorkoutStep } from '../../types/plan';
import { calculateWorkoutDurationMinutes } from '../../utils/format';
import { getRestArt, SPORT_ART_FOCUS } from '../../utils/sportIcons';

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
  onOpenZones: (subtab: ZoneSettingsTab) => void;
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

/**
 * The sheet a workout in the coach chat opens: the same page as on the Week and Today pages,
 * with Edit, Invite and View full plan under it. Edit and Invite need the workout's row in the
 * plan; without one (the coach changed the plan since) only View full plan is left. A rest day
 * gets a moon and a short text instead.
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
  onOpenZones,
}: ChatWorkoutSheetProps) {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { t, language } = useLanguage();

  const isRest = !workout || (workout.sport || '').toLowerCase() === 'rest';
  const detail = useMemo<WorkoutDetail | null>(() => {
    if (!workout || isRest) return null;
    const source = (planWorkout ?? (workout as PlannedWorkout)).source;
    return {
      sport: workout.sport || '',
      title: workout.description || '',
      date: workout.date,
      minutes: calculateWorkoutDurationMinutes(workout),
      points: Math.round(workout.target_rooka || (workout as any).rookaPoints || 0),
      steps: parseSteps(workout),
      note: workout.details?.trim() || undefined,
      byCoach: source !== 'user' && source !== 'template',
      isCompleted: Boolean(planWorkout?.isCompleted),
    };
  }, [workout, planWorkout, isRest]);

  if (!detail) {
    const dateLabel = workout?.date
      ? new Date(`${workout.date}T12:00:00`).toLocaleDateString(getLocaleTag(language), { weekday: 'short', day: 'numeric', month: 'short' })
      : t('common.today', 'Today');
    return (
      <BottomSheetModal visible={visible} onClose={onClose} onHidden={onHidden} showHandle>
        <View className="rounded-card overflow-hidden bg-theme-inset" style={{ aspectRatio: 2.6 }}>
          <Image
            source={getRestArt(scheme)}
            contentFit="cover"
            contentPosition={SPORT_ART_FOCUS}
            transition={150}
            style={StyleSheet.absoluteFill}
            accessible={false}
          />
        </View>
        <Text className="text-sm font-medium text-theme-muted mt-3">{dateLabel}</Text>
        <Text className="text-2xl font-extrabold text-theme-text mt-0.5">{t('common.restDay', 'Rest Day')}</Text>
        <Text className="text-base text-theme-muted mt-2 mb-5">
          {/* A rest day can be any day of the plan; only an empty pill is about today */}
          {workout ? t('dashboard.restDayDetails') : t('coach.noWorkoutScheduled', 'No structured workout scheduled for today.')}
        </Text>
        <TodayActionButton label={t('coach.viewFullPlan', 'View full plan')} icon="calendar-outline" onPress={onViewPlan} />
      </BottomSheetModal>
    );
  }

  const actions = planWorkout ? (
    <>
      <View className="flex-row items-center gap-2">
        {/* The big button is one every athlete can use; without rooka+, Edit is a small locked one. */}
        <TodayActionButton
          className="flex-1"
          label={canEdit ? t('dashboard.weekEditWorkout', 'Edit workout') : t('coach.viewPlanShort')}
          icon={canEdit ? 'create-outline' : 'calendar-outline'}
          onPress={() => (canEdit ? onEdit(planWorkout) : onViewPlan())}
        />
        {canEdit ? null : (
          <TodayIconButton icon="create-outline" locked label={t('dashboard.weekEditWorkout', 'Edit workout')} onPress={onUpgrade} />
        )}
        <TodayIconButton icon="person-add-outline" label={t('common.invite', 'Invite')} onPress={() => onInvite(planWorkout)} />
      </View>
      {canEdit ? (
        <TouchableOpacity onPress={onViewPlan} accessibilityRole="button" className="items-center pt-3.5">
          <Text className="text-sm font-bold" style={{ color: theme.tint }}>
            {t('coach.viewFullPlan', 'View full plan')}
          </Text>
        </TouchableOpacity>
      ) : null}
    </>
  ) : (
    <TodayActionButton label={t('coach.viewFullPlan', 'View full plan')} icon="calendar-outline" onPress={onViewPlan} />
  );

  return (
    <WorkoutDetailSheet
      visible={visible}
      onClose={onClose}
      onHidden={onHidden}
      workout={detail}
      actions={actions}
      onOpenZones={onOpenZones}
    />
  );
}
