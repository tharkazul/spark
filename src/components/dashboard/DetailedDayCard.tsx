import { SheetSurface, SHEET_BACKDROP } from '@/components/ui/SheetSurface';
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { SportType, WorkoutItem } from '../../types/dashboard';
import type { Activity } from '../../types/activity';
import { DayAgenda } from './MicroPlanAgendaCard';
import { MatchedActualStrip, UnplannedActivityCard } from './ActualActivityStrip';
import { formatActualSummary, isRestDayHonored, skippedSessionTitle } from '../../utils/dayActuals';
import { SemanticColors } from '../../constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { calculateWorkoutDurationMinutes, formatDuration } from '../../utils/format';
import { firstSentence } from '../../utils/stepSummary';
import { getRestArt, getSportArt, SPORT_ART_FOCUS } from '../../utils/sportIcons';
import { WorkoutStructureBar } from './WorkoutStructureBar';
import { WhyThisWorkoutSheet } from './WhyThisWorkoutSheet';
import { MethodChip } from '../training/MethodChip';
import { TrainingMethodSheet } from '../training/TrainingMethodSheet';
import { TodayActionButton, TodayIconButton } from '../home/today/TodayControls';
import { isMethodKey } from '../../utils/trainingMethods';
import type { TrainingMethodKey } from '../../types/season';
import { useLanguage } from '../../context/LanguageContext';
import { getLocaleTag } from '../../locales/i18n';

export const getLocalizedDayName = (dayName: string, t: any) => {
  const upper = (dayName || '').toUpperCase();
  if (upper.startsWith('MON')) return t('days.monShort', 'Mon');
  if (upper.startsWith('TUE')) return t('days.tueShort', 'Tue');
  if (upper.startsWith('WED')) return t('days.wedShort', 'Wed');
  if (upper.startsWith('THU')) return t('days.thuShort', 'Thu');
  if (upper.startsWith('FRI')) return t('days.friShort', 'Fri');
  if (upper.startsWith('SAT')) return t('days.satShort', 'Sat');
  if (upper.startsWith('SUN')) return t('days.sunShort', 'Sun');
  return dayName;
};

export const getLocalizedDayAbbr = (dayName: string, t: any) => {
  const upper = (dayName || '').toUpperCase();
  if (upper.startsWith('MON')) return t('days.monAbbr', 'MON');
  if (upper.startsWith('TUE')) return t('days.tueAbbr', 'TUE');
  if (upper.startsWith('WED')) return t('days.wedAbbr', 'WED');
  if (upper.startsWith('THU')) return t('days.thuAbbr', 'THU');
  if (upper.startsWith('FRI')) return t('days.friAbbr', 'FRI');
  if (upper.startsWith('SAT')) return t('days.satAbbr', 'SAT');
  if (upper.startsWith('SUN')) return t('days.sunAbbr', 'SUN');
  return dayName.slice(0, 3).toUpperCase();
};

interface DetailedDayCardProps {
  day: DayAgenda;
  weatherTemp?: string;
  weatherIcon?: string;
  /** The open day: its sessions as art cards. The other days are one row each. */
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onAdaptPress: () => void;
  onAddWorkout: (dayName: string, dateStr: string) => void;
  /** Opens the workout sheet; `edit` opens it straight in edit mode instead of to read. */
  onSelectWorkout: (workout: WorkoutItem, options?: { edit?: boolean }) => void;
  /** Opens the logged activity detail view when tapping an actual/unplanned activity strip. */
  onSelectActivity?: (activity: Activity) => void;
  onDeleteWorkout: (workoutId: string) => void;
  onInvitePartner: (workout: WorkoutItem) => void;
  hasAnyDevices?: boolean;
  syncingWorkoutId?: string | null;
  syncedWorkoutIds?: Record<string, boolean>;
  onSendWorkoutToDevice?: (workout: WorkoutItem) => Promise<boolean | void> | void;
  /** TrainerDay is connected: bike workouts get "Send to TrainerDay" in their menu. */
  hasTrainerDay?: boolean;
  onSendWorkoutToTrainerDay?: (workout: WorkoutItem) => void;
  canEdit?: boolean;
  onUpgradePress?: () => void;
  /** Without rooka+, the add button asks the coach instead of opening the editor. */
  onAskCoachToAdd?: (day: DayAgenda) => void;
  /** A session earlier this week was missed, so today's rest can't be called "on track". */
  weekHasMissed?: boolean;
}

const THUMB = 56;

const isRest = (sport?: SportType | string) => String(sport || '').toUpperCase() === 'REST';

/** "#RRGGBB" + two-digit hex alpha. */
const withAlpha = (hex: string, alpha: string) => (hex.length === 7 ? hex + alpha : hex);

/** "30 min · +38 rooka" */
function workoutMeta(workout: WorkoutItem) {
  const mins = calculateWorkoutDurationMinutes(workout);
  const points = Math.round(workout.rookaPoints || 0);
  return [mins > 0 ? formatDuration(mins) : null, points > 0 ? `+${points} rooka` : null].filter(Boolean).join(' · ');
}

/** The green check on a finished day's thumbnail or rest moon, ringed in the card colour. */
function DoneBadge({ size = 18 }: { size?: number }) {
  const theme = useTheme();
  return (
    <View style={{ position: 'absolute', right: -4, bottom: -4, backgroundColor: theme.card, borderRadius: size, padding: 2 }}>
      <View
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: SemanticColors.success.main }}
        className="items-center justify-center"
      >
        <Ionicons name="checkmark" size={Math.round(size * 0.7)} color="#FFFFFF" />
      </View>
    </View>
  );
}

/**
 * One day of the Week page. The open day (`isExpanded`) shows each session as a card
 * over its sport art: title, time and points, the steps bar, the actual activity once
 * done, the coach's point, and Edit / Send / Invite, with the rest in the ⋯ menu.
 * Every other day is a single row with an art thumbnail; tapping it opens that day.
 */
export function DetailedDayCard({
  day,
  weatherTemp,
  weatherIcon,
  isExpanded = true,
  onToggleExpand,
  onAdaptPress,
  onAddWorkout,
  onSelectWorkout,
  onSelectActivity,
  onDeleteWorkout,
  onInvitePartner,
  hasAnyDevices = false,
  syncingWorkoutId = null,
  syncedWorkoutIds: externalSyncedIds,
  onSendWorkoutToDevice,
  hasTrainerDay = false,
  onSendWorkoutToTrainerDay,
  canEdit = true,
  onUpgradePress,
  onAskCoachToAdd,
  weekHasMissed = false,
}: DetailedDayCardProps) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = useTheme();
  const { t, language } = useLanguage();
  const [activeMenuWorkout, setActiveMenuWorkout] = useState<WorkoutItem | null>(null);
  const [whyWorkout, setWhyWorkout] = useState<WorkoutItem | null>(null);
  const [openMethod, setOpenMethod] = useState<TrainingMethodKey | null>(null);
  const [localSyncedIds, setLocalSyncedIds] = useState<Record<string, boolean>>({});
  const syncedWorkoutIds = { ...localSyncedIds, ...(externalSyncedIds || {}) };

  const activeWorkouts = (day.workouts || []).filter((w) => !isRest(w.type));
  const loggedActivities = day.loggedActivities || [];
  const unplannedActivities = day.unplannedActivities || [];
  const hasLoggedActivities = loggedActivities.length > 0;
  const isRestDay = activeWorkouts.length === 0;
  const skippedTitle = isRestDay ? skippedSessionTitle(day.workouts) : null;
  // A rest day only counts as "honored" once it is over, if the plan actually scheduled
  // rest (a REST entry), AND if no activity was logged on that day.
  const isRestExecuted = isRestDayHonored(day);
  // Today's rest is still in progress: "on track" only while nothing is logged and nothing was missed.
  const isRestToday = isRestDay && Boolean(day.isToday);
  const allDone = !isRestDay && activeWorkouts.every((w) => w.isCompleted);
  const missed = !isRestDay && Boolean(day.isPast) && !day.isToday && !allDone;

  // "Sat 19": the short day and the day of the month from the localized date ("Dec 19", "19 dec").
  const shortLabel = `${getLocalizedDayName(day.dayName, t)} ${(day.dateStr.match(/\d+/) || [''])[0]}`.trim();

  const addWorkout = () => {
    if (!canEdit) {
      onUpgradePress?.();
    } else {
      onAddWorkout(day.dayName, day.dateStr);
    }
  };

  // -------------------------------------------------------------
  // A DAY THAT ISN'T OPEN: one row with an art thumbnail
  // -------------------------------------------------------------
  if (!isExpanded) {
    const primary = activeWorkouts[0];
    const firstLogged = unplannedActivities[0] || loggedActivities[0];
    const more = (n: number) => (n > 0 ? t('home.tomorrowMore', { count: n }) : null);

    let art: ReturnType<typeof getSportArt> | null = null;
    let title: string;
    let meta: string | null;
    let done = false;
    if (primary) {
      art = getSportArt(primary.type, primary.title, scheme);
      title = primary.title;
      meta = [missed ? t('dashboard.weekMissed', 'Missed') : null, workoutMeta(primary), more(activeWorkouts.length - 1)]
        .filter(Boolean)
        .join(' · ');
      done = allDone;
    } else if (firstLogged) {
      // A rest day with an activity anyway: the row is that activity.
      const sport = String(firstLogged.sport_type || firstLogged.type || '');
      const points = loggedActivities.reduce((sum, a) => sum + Math.round(Number(a.rooka_score) || 0), 0);
      art = getSportArt(sport, firstLogged.name, scheme);
      title = firstLogged.name || sport;
      meta = [formatActualSummary(firstLogged).durationText, points > 0 ? `+${points} rooka` : null, more(loggedActivities.length - 1)]
        .filter(Boolean)
        .join(' · ');
      done = true;
    } else {
      art = getRestArt(scheme);
      title = t('common.restDay', 'Rest Day');
      meta = skippedTitle;
      done = isRestExecuted;
    }

    return (
      <TouchableOpacity
        onPress={() => onToggleExpand?.()}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={[day.isToday ? t('common.today', 'Today') : shortLabel, title, meta, done ? t('common.done', 'Done') : null]
          .filter(Boolean)
          .join(', ')}
        className="flex-row items-center gap-3.5 bg-theme-card border border-theme-border rounded-card p-3"
      >
        <View style={{ width: THUMB, height: THUMB }}>
          <View
            style={{ width: THUMB, height: THUMB, borderRadius: 14, opacity: missed ? 0.45 : 1 }}
            className="overflow-hidden bg-theme-inset items-center justify-center"
          >
            {art ? (
              <Image source={art} contentFit="cover" contentPosition={SPORT_ART_FOCUS} style={StyleSheet.absoluteFill} accessible={false} />
            ) : (
              <Ionicons name="moon" size={22} color={theme.textSecondary} />
            )}
          </View>
          {done ? <DoneBadge /> : null}
        </View>
        <View className="flex-1">
          <Text
            className={`text-xs font-bold ${day.isToday ? '' : 'text-theme-muted'}`}
            style={day.isToday ? { color: theme.tint } : undefined}
          >
            {day.isToday ? t('common.today', 'Today') : shortLabel}
          </Text>
          <Text className="text-base font-bold text-theme-text mt-0.5" numberOfLines={1}>
            {title}
          </Text>
          {meta ? (
            <Text className="text-sm text-theme-muted mt-0.5" numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
      </TouchableOpacity>
    );
  }

  // -------------------------------------------------------------
  // THE OPEN DAY
  // -------------------------------------------------------------
  const longLabel = (() => {
    if (day.isToday) return t('common.today', 'Today');
    if (!day.fullDate) return shortLabel;
    const s = new Date(`${day.fullDate}T12:00:00`).toLocaleDateString(getLocaleTag(language), {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    });
    return s.charAt(0).toUpperCase() + s.slice(1);
  })();
  const chipFill = scheme === 'dark' ? 'rgba(15, 23, 42, 0.6)' : 'rgba(255, 255, 255, 0.8)';

  return (
    <View className="gap-y-3 mt-1">
      {/* The day, and its weather */}
      <View className="flex-row items-center justify-between px-0.5">
        <Text className="text-xl font-extrabold text-theme-text">{longLabel}</Text>
        {weatherTemp ? (
          <View className="flex-row items-center gap-1.5">
            <Ionicons name={(weatherIcon as any) || 'partly-sunny-outline'} size={16} color={theme.textSecondary} />
            <Text className="text-sm font-bold text-theme-muted">{weatherTemp}</Text>
          </View>
        ) : null}
      </View>

      {isRestDay ? (
        <View className="rounded-card overflow-hidden bg-theme-card border border-theme-border">
          {/* The rest-day art, fading into the card, like a session's */}
          <View style={{ aspectRatio: 2.2 }}>
            <Image
              source={getRestArt(scheme)}
              contentFit="cover"
              contentPosition={SPORT_ART_FOCUS}
              transition={150}
              style={StyleSheet.absoluteFill}
              accessible={false}
            />
            <LinearGradient
              colors={[withAlpha(theme.card, '00'), theme.card]}
              locations={[0.72, 1]}
              style={StyleSheet.absoluteFill}
            />
          </View>
          <View className="px-4 pb-4">
            <View className="flex-row items-center gap-x-1.5">
              {isRestExecuted ? <Ionicons name="checkmark-circle" size={20} color={SemanticColors.success.main} /> : null}
              <Text className="text-lg font-extrabold text-theme-text">{t('common.restDay', 'Rest Day')}</Text>
            </View>
            {skippedTitle ? (
              <Text className="text-sm font-bold text-theme-text mt-1">{skippedTitle}</Text>
            ) : null}
            <Text className="text-sm text-theme-muted mt-1">
              {hasLoggedActivities
                ? t('dashboard.restDayActiveDetails', 'Planned as a rest day — activity logged below.')
                : isRestExecuted
                ? t('dashboard.restDayHonoredSummary', 'Rest day completed')
                : isRestToday
                ? t('dashboard.restDayTodayDetails', 'Rest today. Aim for good sleep and some gentle mobility.')
                : t('dashboard.restDayDetails', 'Aim for 8 hours of sleep and adequate hydration to prepare for upcoming workouts.')}
            </Text>
            {loggedActivities.length > 0 ? (
              <View className="mt-4 gap-y-2">
                {loggedActivities.map((act) => (
                  <UnplannedActivityCard key={String(act.id)} activity={act} onPress={onSelectActivity} />
                ))}
              </View>
            ) : null}
          </View>
        </View>
      ) : (
        activeWorkouts.map((workout) => {
          const meta = workoutMeta(workout);
          const notePreview = firstSentence(workout.coachNote);
          const isWorkoutSynced = Boolean(workout.isSynced || syncedWorkoutIds[workout.id]);
          const open = () => {
            Haptics.selectionAsync();
            onSelectWorkout(workout);
          };
          const sendToDevice =
            hasAnyDevices && onSendWorkoutToDevice
              ? async () => {
                  const ok = await onSendWorkoutToDevice(workout);
                  if (ok !== false) setLocalSyncedIds((prev) => ({ ...prev, [workout.id]: true }));
                }
              : null;

          return (
            <View key={workout.id} className="rounded-card overflow-hidden bg-theme-card border border-theme-border">
              {/* Art, fading into the card */}
              <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`${workout.title}, ${meta}`}>
                <View style={{ aspectRatio: 2.2 }}>
                  <Image
                    source={getSportArt(workout.type, workout.title, scheme)}
                    contentFit="cover"
                    contentPosition={SPORT_ART_FOCUS}
                    transition={150}
                    style={StyleSheet.absoluteFill}
                    accessible={false}
                  />
                  <LinearGradient
                    colors={[withAlpha(theme.card, '00'), theme.card]}
                    locations={[0.72, 1]}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
              </Pressable>
              {workout.isCompleted ? (
                <View
                  pointerEvents="none"
                  className="absolute top-3 left-3 flex-row items-center gap-1 px-2.5 py-1 rounded-full"
                  style={{ backgroundColor: SemanticColors.success.main }}
                >
                  <Ionicons name="checkmark-circle" size={13} color="#FFFFFF" />
                  <Text className="text-xs font-extrabold text-white">{t('common.done', 'Done')}</Text>
                </View>
              ) : null}
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync();
                  setActiveMenuWorkout(workout);
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('dashboard.weekMoreOptions', 'More options')}
                className="absolute top-3 right-3 items-center justify-center rounded-full"
                style={{ width: 36, height: 36, backgroundColor: chipFill }}
              >
                <Ionicons name="ellipsis-horizontal" size={18} color={theme.text} />
              </TouchableOpacity>

              <View className="px-4 pb-4 gap-y-3">
                <Pressable onPress={open} accessibilityRole="button">
                  <Text numberOfLines={2} className="text-lg font-extrabold text-theme-text leading-snug">
                    {workout.title}
                  </Text>
                  <View className="flex-row items-center gap-2 mt-1 flex-wrap">
                    {meta ? (
                      <Text style={{ fontVariant: ['tabular-nums'] }} className="text-sm font-semibold text-theme-muted">
                        {meta}
                      </Text>
                    ) : null}
                    {isMethodKey(workout.method) ? (
                      <MethodChip method={workout.method} onPress={() => setOpenMethod(workout.method as TrainingMethodKey)} />
                    ) : null}
                  </View>
                </Pressable>

                {workout.steps && workout.steps.length > 0 ? (
                  <WorkoutStructureBar steps={workout.steps} sport={workout.type} className="my-0" />
                ) : null}

                {workout.matchedActivity ? <MatchedActualStrip activity={workout.matchedActivity} onPress={onSelectActivity} /> : null}

                {/* The coach's point in one line; the whole note is in the Why sheet. */}
                <TouchableOpacity
                  onPress={() => {
                    Haptics.selectionAsync();
                    setWhyWorkout(workout);
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={workout.coachNote || t('whyWorkout.titleShort')}
                  className="flex-row items-center gap-2"
                >
                  <Ionicons name={notePreview ? 'chatbubble-ellipses-outline' : 'sparkles'} size={15} color={theme.tint} />
                  <Text className="flex-1 text-sm text-theme-text" numberOfLines={1}>
                    {notePreview || t('whyWorkout.titleShort')}
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={theme.textSecondary} />
                </TouchableOpacity>

                <View className="flex-row items-center gap-2">
                  {/* The big button is one every athlete can use: Edit with rooka+, otherwise
                      Send or View, as on the Today card, with Edit as a small locked one. */}
                  {canEdit ? (
                    <TodayActionButton
                      className="flex-1"
                      label={t('dashboard.weekEditWorkout', 'Edit workout')}
                      icon="create-outline"
                      onPress={() => onSelectWorkout(workout, { edit: true })}
                    />
                  ) : sendToDevice && !workout.isCompleted ? (
                    <TodayActionButton
                      className="flex-1"
                      label={isWorkoutSynced ? t('dashboard.onDevice', 'On device ✓').replace('✓', '').trim() : t('dashboard.sendToDeviceShort')}
                      icon={isWorkoutSynced ? 'checkmark-circle' : 'watch-outline'}
                      loading={syncingWorkoutId === workout.id}
                      done={isWorkoutSynced}
                      onPress={sendToDevice}
                    />
                  ) : (
                    <TodayActionButton className="flex-1" label={t('home.viewWorkout')} icon="document-text-outline" onPress={open} />
                  )}
                  {canEdit && sendToDevice ? (
                    <TodayIconButton
                      icon="watch-outline"
                      label={isWorkoutSynced ? t('dashboard.onDevice', 'On device ✓') : t('dashboard.sendToDevice', 'Send to device')}
                      loading={syncingWorkoutId === workout.id}
                      done={isWorkoutSynced}
                      onPress={sendToDevice}
                    />
                  ) : null}
                  {canEdit ? null : (
                    <TodayIconButton
                      icon="create-outline"
                      locked
                      label={t('dashboard.weekEditWorkout', 'Edit workout')}
                      onPress={() => onUpgradePress?.()}
                    />
                  )}
                  <TodayIconButton
                    icon="person-add-outline"
                    label={t('common.invite', 'Invite')}
                    onPress={() => onInvitePartner(workout)}
                  />
                </View>
              </View>
            </View>
          );
        })
      )}

      {/* Extra activities logged on a training day */}
      {!isRestDay && unplannedActivities.length > 0 ? (
        <View className="gap-y-2">
          {unplannedActivities.map((act) => (
            <UnplannedActivityCard key={String(act.id)} activity={act} onPress={onSelectActivity} />
          ))}
        </View>
      ) : null}

      {/* With rooka+ the editor; without it the coach, who can add a workout for anyone. Asking
          for one on a day that's over makes no sense, so there the button is left out. */}
      {canEdit || !day.isPast || day.isToday ? (
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync();
            if (canEdit) addWorkout();
            else onAskCoachToAdd?.(day);
          }}
          activeOpacity={0.75}
          accessibilityRole="button"
          className="h-[52px] flex-row items-center justify-center gap-2 px-3 rounded-control border border-dashed border-theme-border"
        >
          <Ionicons name={canEdit ? 'add' : 'chatbubble-ellipses-outline'} size={20} color={theme.tint} />
          <Text className="text-base font-bold" style={{ color: theme.tint, flexShrink: 1 }} numberOfLines={1}>
            {canEdit ? t('dashboard.menuAddWorkout', 'Add workout') : t('dashboard.askCoachToAdd')}
          </Text>
        </TouchableOpacity>
      ) : null}

      {/* Overflow Menu Modal */}
      {activeMenuWorkout && (
        <Modal
          visible={Boolean(activeMenuWorkout)}
          transparent
          animationType="fade"
          onRequestClose={() => setActiveMenuWorkout(null)}
        >
          <Pressable
            style={{ flex: 1, backgroundColor: SHEET_BACKDROP, justifyContent: 'flex-end' }}
            onPress={() => setActiveMenuWorkout(null)}
          >
            <SheetSurface padBottom={16} className="p-4">
              <Text className="text-base font-bold text-theme-text mb-3 px-2">
                {activeMenuWorkout.title}
              </Text>

              <TouchableOpacity
                onPress={() => {
                  setActiveMenuWorkout(null);
                  addWorkout();
                }}
                className="py-3 px-2 flex-row items-center gap-3 border-b border-theme-border/40"
              >
                <Ionicons name="add-circle-outline" size={20} color={theme.tint} />
                <Text className="text-sm font-semibold text-theme-text flex-1">{t('dashboard.menuAddWorkout', 'Add workout')}</Text>
                {!canEdit && (
                  <View className="flex-row items-center gap-1 bg-theme-accent/15 px-2 py-0.5 rounded-full">
                    <Ionicons name="lock-closed" size={10} color={theme.tint} />
                    <Text className="text-[10px] font-bold text-theme-accent">ROOKA+</Text>
                  </View>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  setActiveMenuWorkout(null);
                  onAdaptPress();
                }}
                className="py-3 px-2 flex-row items-center gap-3 border-b border-theme-border/40"
              >
                <Ionicons name="calendar-outline" size={20} color={theme.tint} />
                <Text className="text-sm font-semibold text-theme-text">{t('dashboard.menuMoveAdapt', 'Move or adapt session')}</Text>
              </TouchableOpacity>

              {hasAnyDevices && onSendWorkoutToDevice && (
                <TouchableOpacity
                  onPress={() => {
                    const target = activeMenuWorkout;
                    setActiveMenuWorkout(null);
                    if (target) onSendWorkoutToDevice(target);
                  }}
                  className="py-3 px-2 flex-row items-center gap-3 border-b border-theme-border/40"
                >
                  <Ionicons name="watch-outline" size={20} color={theme.tint} />
                  <Text className="text-sm font-semibold text-theme-text">
                    {t('dashboard.sendToDevice', 'Send to device')}
                  </Text>
                </TouchableOpacity>
              )}

              {hasTrainerDay && onSendWorkoutToTrainerDay && activeMenuWorkout.type === 'BIKE' && (
                <TouchableOpacity
                  onPress={() => {
                    const target = activeMenuWorkout;
                    setActiveMenuWorkout(null);
                    if (target) onSendWorkoutToTrainerDay(target);
                  }}
                  className="py-3 px-2 flex-row items-center gap-3 border-b border-theme-border/40"
                >
                  <Ionicons name="bicycle-outline" size={20} color={theme.tint} />
                  <Text className="text-sm font-semibold text-theme-text">
                    {t('dashboard.sendToTrainerDay', 'Send to TrainerDay')}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => {
                  setActiveMenuWorkout(null);
                  if (!canEdit) {
                    onUpgradePress?.();
                  } else {
                    const toDeleteId = activeMenuWorkout.id;
                    onDeleteWorkout(toDeleteId);
                  }
                }}
                className="py-3 px-2 flex-row items-center gap-3"
              >
                <Ionicons name="trash-outline" size={20} color={canEdit ? "#EF4444" : "#94A3B8"} />
                <Text className={`text-sm font-semibold ${canEdit ? 'text-rose-500' : 'text-theme-muted'} flex-1`}>{t('dashboard.menuDeleteWorkout', 'Delete workout')}</Text>
                {!canEdit && (
                  <View className="flex-row items-center gap-1 bg-theme-accent/15 px-2 py-0.5 rounded-full">
                    <Ionicons name="lock-closed" size={10} color={theme.tint} />
                    <Text className="text-[10px] font-bold text-theme-accent">ROOKA+</Text>
                  </View>
                )}
              </TouchableOpacity>
            </SheetSurface>
          </Pressable>
        </Modal>
      )}

      {/* WHY THIS WORKOUT SHEET */}
      <TrainingMethodSheet method={openMethod} from="chip" onClose={() => setOpenMethod(null)} />
      <WhyThisWorkoutSheet
        visible={Boolean(whyWorkout)}
        workout={whyWorkout}
        dayName={day.dayName}
        onClose={() => setWhyWorkout(null)}
      />
    </View>
  );
}

export default DetailedDayCard;
