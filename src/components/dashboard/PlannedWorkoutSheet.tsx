import React, { useMemo } from 'react';
import { View } from 'react-native';

import { useLanguage } from '../../context/LanguageContext';
import type { Activity } from '../../types/activity';
import type { WorkoutItem } from '../../types/dashboard';
import type { WorkoutStep } from '../../types/plan';
import { calculateWorkoutDurationMinutes } from '../../utils/format';
import { TodayActionButton, TodayIconButton } from '../home/today/TodayControls';
import { WorkoutDetail, WorkoutDetailSheet, ZoneSettingsTab } from '../workout/WorkoutDetailSheet';

interface PlannedWorkoutSheetProps {
  visible: boolean;
  workout: WorkoutItem | null;
  onClose: () => void;
  onHidden: () => void;
  canEdit: boolean;
  hasAnyDevices: boolean;
  isSending: boolean;
  isSent: boolean;
  onSendToDevice: (workout: WorkoutItem) => void;
  onEdit: (workout: WorkoutItem) => void;
  onInvite: (workout: WorkoutItem) => void;
  onWhy: (workout: WorkoutItem) => void;
  onOpenActivity: (activity: Activity) => void;
  onOpenZones: (subtab: ZoneSettingsTab) => void;
}

/** The workout page as the Today and Week pages open it, with Send, Edit and Invite under it. */
export function PlannedWorkoutSheet({
  visible,
  workout,
  onClose,
  onHidden,
  canEdit,
  hasAnyDevices,
  isSending,
  isSent,
  onSendToDevice,
  onEdit,
  onInvite,
  onWhy,
  onOpenActivity,
  onOpenZones,
}: PlannedWorkoutSheetProps) {
  const { t } = useLanguage();
  const detail = useMemo<WorkoutDetail | null>(
    () =>
      workout
        ? {
            sport: String(workout.type || ''),
            title: workout.title,
            date: workout.date,
            minutes: calculateWorkoutDurationMinutes(workout),
            points: Math.round(workout.rookaPoints || 0),
            steps: (workout.steps as WorkoutStep[] | undefined) ?? [],
            note: workout.coachNote || workout.notes?.trim() || undefined,
            byCoach: Boolean(workout.isCoachCreated),
            isCompleted: workout.isCompleted,
            matchedActivity: workout.matchedActivity,
          }
        : null,
    [workout]
  );
  if (!workout || !detail) return null;

  const invite = t('common.invite', 'Invite');
  const edit = t('dashboard.weekEditWorkout', 'Edit workout');
  // The big button is one every athlete can use: Send, or Edit with rooka+, or Invite.
  const main = hasAnyDevices && !workout.isCompleted ? 'send' : canEdit ? 'edit' : 'invite';

  return (
    <WorkoutDetailSheet
      visible={visible}
      onClose={onClose}
      onHidden={onHidden}
      workout={detail}
      onWhy={() => onWhy(workout)}
      onOpenActivity={onOpenActivity}
      onOpenZones={onOpenZones}
      actions={
        <View className="flex-row items-center gap-2">
          {main === 'send' ? (
            <TodayActionButton
              className="flex-1"
              label={isSent ? t('dashboard.onDevice', 'On device ✓').replace('✓', '').trim() : t('dashboard.sendToDeviceShort')}
              icon={isSent ? 'checkmark-circle' : 'watch-outline'}
              loading={isSending}
              done={isSent}
              onPress={() => onSendToDevice(workout)}
            />
          ) : main === 'edit' ? (
            <TodayActionButton className="flex-1" label={edit} icon="create-outline" onPress={() => onEdit(workout)} />
          ) : (
            <TodayActionButton className="flex-1" label={invite} icon="person-add-outline" onPress={() => onInvite(workout)} />
          )}
          {main === 'edit' ? null : (
            <TodayIconButton icon="create-outline" locked={!canEdit} label={edit} onPress={() => onEdit(workout)} />
          )}
          {main === 'invite' ? null : (
            <TodayIconButton icon="person-add-outline" label={invite} onPress={() => onInvite(workout)} />
          )}
        </View>
      }
    />
  );
}
