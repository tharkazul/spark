import { SheetSurface, SHEET_BACKDROP } from '@/components/ui/SheetSurface';
import React, { useEffect, useRef, useState } from 'react';
import {
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
  Modal,
  Pressable,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { SportType, WorkoutItem } from '../../types/dashboard';
import type { Activity } from '../../types/activity';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { SportMedallion } from '../ui/SportMedallion';
import { DayAgenda } from './MicroPlanAgendaCard';
import { MatchedActualStrip, UnplannedActivityCard } from './ActualActivityStrip';
import { formatActualSummary, isRestDayHonored } from '../../utils/dayActuals';
import { sportColor } from '../../constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { calculateWorkoutDurationMinutes, formatDuration } from '../../utils/format';
import { firstSentence, summarizeSteps } from '../../utils/stepSummary';
import { WorkoutStructureBar } from './WorkoutStructureBar';
import { WhyThisWorkoutSheet } from './WhyThisWorkoutSheet';
import { MethodChip } from '../training/MethodChip';
import { TrainingMethodSheet } from '../training/TrainingMethodSheet';
import { isMethodKey } from '../../utils/trainingMethods';
import type { TrainingMethodKey } from '../../types/season';
import { useLanguage } from '../../context/LanguageContext';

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
  /** A session earlier this week was missed, so today's rest can't be called "on track". */
  weekHasMissed?: boolean;
}


/** Small "🔒 ROOKA+" pill shown on actions that need a Rooka+ subscription (tapping opens the paywall). */
function RookaPlusBadge() {
  const theme = useTheme();
  return (
    <View className="flex-row items-center gap-1 bg-theme-accent/15 px-1.5 py-0.5 rounded-full ml-1">
      <Ionicons name="lock-closed" size={9} color={theme.tint} />
      <Text className="text-[9px] font-bold text-theme-accent">ROOKA+</Text>
    </View>
  );
}

function PulseOnConfirmWrap({
  justConfirmed,
  children,
}: {
  justConfirmed: boolean;
  children: React.ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);

  useEffect(() => {
    if (justConfirmed && !reducedMotion) {
      scale.value = withSequence(
        withSpring(1.08, { damping: 12, stiffness: 360 }),
        withSpring(1, { damping: 14, stiffness: 260 })
      );
    }
  }, [justConfirmed, reducedMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animatedStyle} className="flex-[1.25]">
      {children}
    </Animated.View>
  );
}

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
  weekHasMissed = false,
}: DetailedDayCardProps) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = useTheme();
  const { t } = useLanguage();
  const [activeMenuWorkout, setActiveMenuWorkout] = useState<WorkoutItem | null>(null);
  const [whyWorkout, setWhyWorkout] = useState<WorkoutItem | null>(null);
  const [openMethod, setOpenMethod] = useState<TrainingMethodKey | null>(null);
  const [localSyncedIds, setLocalSyncedIds] = useState<Record<string, boolean>>({});
  const [justConfirmedId, setJustConfirmedId] = useState<string | null>(null);
  const syncedWorkoutIds = externalSyncedIds ?? localSyncedIds;
  const prevSyncedRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    for (const id of Object.keys(syncedWorkoutIds)) {
      if (syncedWorkoutIds[id] && !prevSyncedRef.current[id]) {
        setJustConfirmedId(id);
      }
    }
    prevSyncedRef.current = { ...syncedWorkoutIds };
  }, [syncedWorkoutIds]);

  const isRest = (sport?: SportType | string) => String(sport || '').toUpperCase() === 'REST';
  const activeWorkouts = (day.workouts || []).filter((w) => !isRest(w.type));
  const loggedActivities = day.loggedActivities || [];
  const unplannedActivities = day.unplannedActivities || [];
  const hasLoggedActivities = loggedActivities.length > 0;
  const isRestDay = activeWorkouts.length === 0;
  // A rest day only counts as "honored" once it is over, if the plan actually scheduled
  // rest (a REST entry), AND if no activity was logged on that day.
  const isRestExecuted = isRestDayHonored(day);
  // Today's rest is still in progress: show a neutral "on track" state only while no activity is logged.
  const isRestToday = isRestDay && Boolean(day.isToday);
  const showRestOnTrack = isRestToday && !hasLoggedActivities && !weekHasMissed;

  // Primary active workout for collapsed summary
  const primaryWorkout = activeWorkouts[0];

  // -------------------------------------------------------------
  // 1. COLLAPSED REST DAY ROW (96pt)
  // -------------------------------------------------------------
  if (!isExpanded && isRestDay) {
    const firstUnplanned = unplannedActivities[0] || loggedActivities[0];
    const firstUnplannedSummary = firstUnplanned ? formatActualSummary(firstUnplanned) : null;
    const totalUnplannedPoints = loggedActivities.reduce((sum, a) => sum + Math.round(Number(a.rooka_score) || 0), 0);

    return (
      <Card
        variant="default"
        activeScale={1}
        onPress={() => {
          onToggleExpand?.();
        }}
        className="mb-3 px-4 py-3 min-h-[96px] justify-center"
      >
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <View className="w-10 h-10 rounded-full bg-theme-inset items-center justify-center relative">
              <Ionicons name="moon" size={18} color={isRestExecuted ? "#10B981" : "#94A3B8"} />
              {isRestExecuted && (
                <View className="absolute -top-1 -right-1 bg-white dark:bg-theme-card rounded-full">
                  <Ionicons name="checkmark-circle" size={14} color="#10B981" />
                </View>
              )}
            </View>
            <View className="flex-1">
              <View className="flex-row items-center gap-2 flex-wrap">
                <Text className="text-base font-bold text-theme-text">
                  {getLocalizedDayName(day.dayName, t)} {day.dateStr}
                </Text>
                {day.isToday && (
                  <Chip variant="neutral" size="sm" label={t('common.today', 'Today')} />
                )}
                {isRestExecuted && (
                  <View className="flex-row items-center gap-1 bg-semantic-success-bg px-2 py-0.5 rounded-full">
                    <Ionicons name="checkmark-circle" size={10} color="#10B981" />
                    <Text className="text-[9px] font-extrabold text-semantic-success-text">
                      {t('dashboard.restHonored', 'HONORED')}
                    </Text>
                  </View>
                )}
                {hasLoggedActivities && (
                  <View className="flex-row items-center gap-1 bg-semantic-warning/15 px-2 py-0.5 rounded-full">
                    <Text className="text-[9px] font-extrabold uppercase text-semantic-warning">
                      {t('dashboard.unplannedBadge', 'UNPLANNED')}
                    </Text>
                  </View>
                )}
                {showRestOnTrack && (
                  <View className="flex-row items-center gap-1 bg-theme-accent/15 px-2 py-0.5 rounded-full">
                    <Ionicons name="time-outline" size={10} color={theme.tint} />
                    <Text className="text-[9px] font-extrabold text-theme-accent">
                      {t('dashboard.restOnTrack', 'ON TRACK')}
                    </Text>
                  </View>
                )}
              </View>
              <Text numberOfLines={1} className="text-xs text-theme-muted mt-0.5">
                {hasLoggedActivities && firstUnplanned
                  ? `${t('common.restDay', 'Rest Day')} + ${firstUnplanned.name || firstUnplanned.sport_type}${
                      firstUnplannedSummary?.durationText ? ` (${firstUnplannedSummary.durationText})` : ''
                    }${loggedActivities.length > 1 ? ` +${loggedActivities.length - 1}` : ''}`
                  : isRestExecuted
                  ? t('dashboard.restDayHonoredSummary', 'Rest day completed')
                  : isRestToday
                  ? t('dashboard.restDayTodayDetails', 'Rest today. Aim for good sleep and some gentle mobility.')
                  : t('dashboard.restDaySummary', 'Rest Day · Aim for 8 hours of sleep & gentle mobility')}
              </Text>
            </View>
          </View>

          {hasLoggedActivities && totalUnplannedPoints > 0 ? (
            <View className="flex-row items-center gap-2">
              <Chip variant="points" size="sm" label={totalUnplannedPoints} />
              <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
            </View>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              label={t('common.add', 'Add')}
              rightIcon={!canEdit ? <RookaPlusBadge /> : undefined}
              onPress={() => {
                if (!canEdit) {
                  onUpgradePress?.();
                } else {
                  onAddWorkout(day.dayName, day.dateStr);
                }
              }}
            />
          )}
        </View>
      </Card>
    );
  }

  // -------------------------------------------------------------
  // 2. COLLAPSED WORKOUT ROW (72pt)
  // -------------------------------------------------------------
  if (!isExpanded && primaryWorkout) {
    const durMins = calculateWorkoutDurationMinutes(primaryWorkout);

    return (
      <Card
        variant="default"
        activeScale={1}
        onPress={() => {
          onToggleExpand?.();
        }}
        className="mb-3 px-4 py-3 h-[72px] justify-center"
      >
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <SportMedallion sport={primaryWorkout.type} title={primaryWorkout.title} size={40} />
            <View className="flex-1">
              <View className="flex-row items-center gap-2">
                <Text className="text-xs font-semibold text-theme-muted uppercase">
                  {getLocalizedDayName(day.dayName, t)} {day.dateStr}
                </Text>
                {day.isToday && (
                  <Chip variant="neutral" size="sm" label={t('common.today', 'Today')} />
                )}
                {/* Same rule as the week bar's check: every workout that day is done. */}
                {activeWorkouts.every((w) => w.isCompleted) && (
                  <View className="flex-row items-center gap-1 bg-semantic-success-bg px-2 py-0.5 rounded-full">
                    <Ionicons name="checkmark-circle" size={11} color="#10B981" />
                    <Text className="text-[10px] font-extrabold text-semantic-success-text">
                      {t('common.doneUpper', 'DONE')}
                    </Text>
                  </View>
                )}
              </View>
              <Text numberOfLines={1} className="text-sm font-bold text-theme-text mt-0.5">
                {primaryWorkout.title}
              </Text>
            </View>
          </View>

          <View className="flex-row items-center gap-2">
            <Chip variant="points" size="sm" label={Math.round(primaryWorkout.rookaPoints || 0)} />
            <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
          </View>
        </View>
      </Card>
    );
  }

  // -------------------------------------------------------------
  // 3. EXPANDED DAY CARD
  // -------------------------------------------------------------
  return (
    <Card
      variant="default"
      className={`mb-4 ${
        day.isToday ? 'border-[1.5px] border-theme-accent' : ''
      }`}
    >
      {/* Header Row */}
      <View className="flex-row items-center justify-between pb-3 border-b border-theme-border/40">
        <View className="flex-row items-center gap-2.5">
          <View>
            <View className="flex-row items-center gap-2">
              <Text className="text-lg font-extrabold text-theme-text">
                {getLocalizedDayName(day.dayName, t)} {day.dateStr}
              </Text>
              {day.isToday && (
                <Chip variant="neutral" size="sm" label={t('common.today', 'Today')} />
              )}
            </View>
            {weatherTemp ? (
              <View className="flex-row items-center gap-1.5 mt-0.5">
                <Ionicons name={(weatherIcon as any) || 'partly-sunny-outline'} size={13} color="#94A3B8" />
                <Text className="text-xs font-medium text-theme-muted">
                  {weatherTemp}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Header Actions: Adapt Button & Overflow Menu */}
        <View className="flex-row items-center gap-1">
          <Button
            variant="neutral"
            size="sm"
            label={t('dashboard.adapt', 'Adapt')}
            leftIcon={<Ionicons name="flash" size={13} color={theme.textSecondary} />}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onAdaptPress();
            }}
          />

          <TouchableOpacity
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            className="w-10 h-10 items-center justify-center rounded-full"
            onPress={() => {
              Haptics.selectionAsync();
              if (primaryWorkout) {
                setActiveMenuWorkout(primaryWorkout);
              } else {
                if (!canEdit) {
                  onUpgradePress?.();
                } else {
                  onAddWorkout(day.dayName, day.dateStr);
                }
              }
            }}
          >
            <Ionicons name="ellipsis-horizontal" size={18} color="#94A3B8" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Workouts List / Rest Day Content */}
      {isRestDay ? (
        <View className="py-4">
          <View className="items-center justify-center">
            <View className="w-12 h-12 rounded-full bg-theme-inset items-center justify-center mb-2 relative">
              <Ionicons name="moon" size={24} color={isRestExecuted ? "#10B981" : "#94A3B8"} />
              {isRestExecuted && (
                <View className="absolute -top-1 -right-1 bg-white dark:bg-theme-card rounded-full">
                  <Ionicons name="checkmark-circle" size={18} color="#10B981" />
                </View>
              )}
            </View>
            <View className="flex-row items-center gap-1.5 flex-wrap justify-center">
              <Text className="text-base font-bold text-theme-text">
                {t('common.restDay', 'Rest Day')}
              </Text>
              {isRestExecuted && (
                <View className="flex-row items-center gap-1 bg-semantic-success-bg px-2 py-0.5 rounded-full">
                  <Ionicons name="checkmark-circle" size={11} color="#10B981" />
                  <Text className="text-[10px] font-extrabold text-semantic-success-text">
                    {t('dashboard.restHonored', 'HONORED')}
                  </Text>
                </View>
              )}
              {hasLoggedActivities && (
                <View className="flex-row items-center gap-1 bg-semantic-warning/15 px-2 py-0.5 rounded-full">
                  <Text className="text-[10px] font-extrabold uppercase text-semantic-warning">
                    {t('dashboard.unplannedBadge', 'UNPLANNED')}
                  </Text>
                </View>
              )}
              {showRestOnTrack && (
                <View className="flex-row items-center gap-1 bg-theme-accent/15 px-2 py-0.5 rounded-full">
                  <Ionicons name="time-outline" size={11} color={theme.tint} />
                  <Text className="text-[10px] font-extrabold text-theme-accent">
                    {t('dashboard.restOnTrack', 'ON TRACK')}
                  </Text>
                </View>
              )}
            </View>
            <Text className="text-xs text-theme-muted text-center max-w-[260px] mt-1">
              {hasLoggedActivities
                ? t('dashboard.restDayActiveDetails', 'Planned as a rest day — activity logged below.')
                : isRestExecuted
                ? t('dashboard.restDayHonoredDetails', 'Great recovery discipline! Rest allows your muscle fibers to repair and cardiovascular adaptations to consolidate.')
                : isRestToday
                ? t('dashboard.restDayTodayDetails', 'Rest today. Aim for good sleep and some gentle mobility.')
                : t('dashboard.restDayDetails', 'Aim for 8 hours of sleep and adequate hydration to prepare for upcoming workouts.')}
            </Text>
          </View>

          {loggedActivities.length > 0 && (
            <View className="mt-3.5 gap-y-2">
              {loggedActivities.map((act) => (
                <UnplannedActivityCard
                  key={String(act.id)}
                  activity={act}
                  onPress={onSelectActivity}
                />
              ))}
            </View>
          )}

          <View className="items-center">
            <Button
              variant="ghost"
              size="sm"
              label={t('dashboard.addWorkoutBtn', '+ Add Workout')}
              rightIcon={!canEdit ? <RookaPlusBadge /> : undefined}
              className="mt-3"
              onPress={() => {
                if (!canEdit) {
                  onUpgradePress?.();
                } else {
                  onAddWorkout(day.dayName, day.dateStr);
                }
              }}
            />
          </View>
        </View>
      ) : (
        <View className="pt-2">
          {activeWorkouts.map((workout, wIdx) => {
            const sportColorCode = sportColor(workout.type, scheme);
            const durMins = calculateWorkoutDurationMinutes(workout);
            const stepLine = summarizeSteps(workout.steps, workout.type, t);
            const notePreview = firstSentence(workout.coachNote);
            const isWorkoutSynced = Boolean(workout.isSynced || syncedWorkoutIds[workout.id]);

            return (
              <View
                key={workout.id}
                className={`py-3.5 ${
                  wIdx < activeWorkouts.length - 1 ? 'border-b border-theme-border/40' : ''
                }`}
              >
                <View className="flex-row items-start gap-3">
                  {/* Left Sport Rail */}
                  <View
                    style={{ backgroundColor: sportColorCode }}
                    className="w-1 self-stretch rounded-full my-0.5"
                  />

                  {/* Sport Medallion */}
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      Haptics.selectionAsync();
                      onSelectWorkout(workout);
                    }}
                  >
                    <SportMedallion sport={workout.type} title={workout.title} size={48} />
                  </TouchableOpacity>

                  {/* Workout Info */}
                  <View className="flex-1">
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => {
                        Haptics.selectionAsync();
                        onSelectWorkout(workout);
                      }}
                    >
                      <Text
                        numberOfLines={2}
                        className="text-base font-bold text-theme-text leading-snug"
                      >
                        {workout.title}
                      </Text>
                    </TouchableOpacity>

                    {/* Meta Row */}
                    <View className="flex-row items-center gap-2 mt-1.5 flex-wrap">
                      <Text
                        style={{ fontVariant: ['tabular-nums'] }}
                        className="text-sm font-bold text-theme-muted font-rajdhani"
                      >
                        {formatDuration(durMins)}
                      </Text>
                      <Text className="text-theme-muted/50">·</Text>
                      <Chip
                        variant="points"
                        size="sm"
                        label={Math.round(workout.rookaPoints || 0)}
                      />
                      {workout.isCompleted && (
                        <View className="flex-row items-center gap-1 bg-semantic-success-bg px-2 py-0.5 rounded-full">
                          <Ionicons name="checkmark-circle" size={11} color="#10B981" />
                          <Text className="text-[10px] font-extrabold text-semantic-success-text">
                            {t('common.doneUpper', 'DONE')}
                          </Text>
                        </View>
                      )}
                      {isMethodKey(workout.method) ? (
                        <MethodChip method={workout.method} onPress={() => setOpenMethod(workout.method as TrainingMethodKey)} />
                      ) : null}
                      <TouchableOpacity
                        onPress={() => {
                          Haptics.selectionAsync();
                          setWhyWorkout(workout);
                        }}
                        activeOpacity={0.7}
                        className="flex-row items-center gap-1 px-2.5 py-0.5 rounded-full border border-theme-border"
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      >
                        <Ionicons name="sparkles" size={11} color={theme.textSecondary} />
                        <Text className="text-[11px] font-bold text-theme-text">
                          {t('whyWorkout.titleShort')}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>

                {/* Matched Actual Activity Metrics (Planned vs Actual) */}
                {workout.matchedActivity ? (
                  <View className="mt-2.5">
                    <MatchedActualStrip
                      activity={workout.matchedActivity}
                      onPress={onSelectActivity}
                    />
                  </View>
                ) : null}

                {/* Structure Bar (if structured steps exist) */}
                {workout.steps && workout.steps.length > 0 && (
                  <View className="mt-2.5">
                    <WorkoutStructureBar steps={workout.steps} sport={workout.type} />
                  </View>
                )}

                {/* The structure in one line, then the coach's point in one
                    line. The coach's full note, which used to sit here as a
                    paragraph and mostly repeated the steps, is in the Why
                    sheet the preview opens. */}
                {stepLine ? (
                  <Text className="mt-2 text-[13px] leading-[18px] text-theme-muted" numberOfLines={2}>
                    {stepLine}
                  </Text>
                ) : null}
                {notePreview ? (
                  <TouchableOpacity
                    onPress={() => {
                      Haptics.selectionAsync();
                      setWhyWorkout(workout);
                    }}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={workout.coachNote}
                    className="mt-2 flex-row items-center gap-2"
                  >
                    <Ionicons name="chatbubble-ellipses-outline" size={14} color={theme.tint} />
                    <Text className="flex-1 text-sm text-theme-text" numberOfLines={1}>
                      {notePreview}
                    </Text>
                    <Ionicons name="chevron-forward" size={14} color={theme.textSecondary} />
                  </TouchableOpacity>
                ) : null}

                {/* Workout Actions */}
                <View className="mt-2.5 flex-row items-center gap-2 w-full">
                  {hasAnyDevices && onSendWorkoutToDevice && (
                    isWorkoutSynced ? (
                      <PulseOnConfirmWrap justConfirmed={justConfirmedId === workout.id}>
                        <Button
                          variant="neutral"
                          size="sm"
                          disabled
                          className="w-full"
                          label={t('dashboard.onDevice', 'On device ✓')}
                          leftIcon={<Ionicons name="checkmark-circle" size={13} color="#10B981" />}
                        />
                      </PulseOnConfirmWrap>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        isLoading={syncingWorkoutId === workout.id}
                        className="flex-[1.25]"
                        label={t('dashboard.sendToDevice', 'Send to device')}
                        leftIcon={<Ionicons name="watch-outline" size={13} color="#FFFFFF" />}
                        onPress={async () => {
                          const ok = await onSendWorkoutToDevice(workout);
                          if (ok !== false) {
                            setLocalSyncedIds((prev) => ({ ...prev, [workout.id]: true }));
                            setJustConfirmedId(workout.id);
                          }
                        }}
                      />
                    )
                  )}
                  <Button
                    variant="neutral"
                    size="sm"
                    className="flex-1"
                    label={t('common.edit', 'Edit')}
                    // A lock instead of the ROOKA+ pill: the pill doesn't fit a third-width button.
                    leftIcon={<Ionicons name={canEdit ? 'create-outline' : 'lock-closed-outline'} size={13} color={theme.textSecondary} />}
                    onPress={() => {
                      if (!canEdit) {
                        onUpgradePress?.();
                      } else {
                        onSelectWorkout(workout, { edit: true });
                      }
                    }}
                  />
                  <Button
                    variant="neutral"
                    size="sm"
                    className="flex-1"
                    label={t('common.inviteWithPlus', '+ Invite')}
                    leftIcon={<Ionicons name="person-add-outline" size={13} color={theme.textSecondary} />}
                    onPress={() => onInvitePartner(workout)}
                  />
                </View>
              </View>
            );
          })}

          {/* Extra / Unplanned Activities logged on this day */}
          {unplannedActivities.length > 0 && (
            <View className="pt-3 mt-1 border-t border-theme-border/40 gap-y-2">
              {unplannedActivities.map((act) => (
                <UnplannedActivityCard
                  key={String(act.id)}
                  activity={act}
                  onPress={onSelectActivity}
                />
              ))}
            </View>
          )}

          {/* Footer: Add Workout button */}
          <View className="pt-1.5 items-center">
            <Button
              variant="ghost"
              size="sm"
              label={t('dashboard.addWorkoutBtn', '+ Add workout')}
              rightIcon={!canEdit ? <RookaPlusBadge /> : undefined}
              onPress={() => {
                if (!canEdit) {
                  onUpgradePress?.();
                } else {
                  onAddWorkout(day.dayName, day.dateStr);
                }
              }}
            />
          </View>
        </View>
      )}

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
                  if (!canEdit) {
                    onUpgradePress?.();
                  } else {
                    onAddWorkout(day.dayName, day.dateStr);
                  }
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
    </Card>
  );
}

export default DetailedDayCard;
