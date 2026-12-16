import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, DeviceEventEmitter, Pressable, Text, View } from 'react-native';
import Animated, { LinearTransition, useReducedMotion } from 'react-native-reanimated';

import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useActivitySources } from '../../hooks/useActivitySources';
import { track } from '../../services/analytics';
import type { WorkoutItem } from '../../types/dashboard';
import {
  computeWeek1SetupState,
  getWeek1AvailabilityConfirmedKey,
  getWeek1DismissedKey,
  getWeek1WorkoutDoneKey,
  pickFirstPlannedWorkout,
  WEEK1_SETUP_EVENT,
  Week1SetupStepId,
} from '../../utils/week1Setup';
import { WeeklyAvailabilityCard } from '../profile/WeeklyAvailabilityCard';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

export interface HomeWeek1SetupCardProps {
  hasAnyDevices: boolean;
  isSyncingDevice?: boolean;
  activityCount: number;
  todayWorkouts?: WorkoutItem[];
  upcomingWeekWorkouts?: WorkoutItem[];
  onSendToDevice: (workout: WorkoutItem) => Promise<boolean | void> | void;
  onOpenWorkout: (workout: WorkoutItem) => void;
  onOpenWeekPlan: () => void;
}

export function HomeWeek1SetupCard({
  hasAnyDevices,
  isSyncingDevice = false,
  activityCount,
  todayWorkouts = [],
  upcomingWeekWorkouts = [],
  onSendToDevice,
  onOpenWorkout,
  onOpenWeekPlan,
}: HomeWeek1SetupCardProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const router = useRouter();
  const { user } = useUser();
  const { hasActivitySource } = useActivitySources();
  const reducedMotion = useReducedMotion();

  const userId = user?.id;

  const [storageReady, setStorageReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [availabilityConfirmed, setAvailabilityConfirmed] = useState(false);
  const [workoutActionDone, setWorkoutActionDone] = useState(false);
  const [availabilitySheetOpen, setAvailabilitySheetOpen] = useState(false);

  const reloadFlags = useCallback(async () => {
    if (!userId) {
      setStorageReady(false);
      return;
    }
    try {
      const [dismissVal, availVal, workoutVal] = await AsyncStorage.multiGet([
        getWeek1DismissedKey(userId),
        getWeek1AvailabilityConfirmedKey(userId),
        getWeek1WorkoutDoneKey(userId),
      ]);
      setDismissed(dismissVal[1] === '1');
      setAvailabilityConfirmed(availVal[1] === '1');
      setWorkoutActionDone(workoutVal[1] === '1');
    } catch {
      // Keep safe defaults on storage read failure
    } finally {
      setStorageReady(true);
    }
  }, [userId]);

  useEffect(() => {
    reloadFlags();
  }, [reloadFlags]);

  useEffect(() => {
    const subSetup = DeviceEventEmitter.addListener(WEEK1_SETUP_EVENT, reloadFlags);
    const subDevices = DeviceEventEmitter.addListener('connectedDevicesChanged', reloadFlags);
    const subApp = AppState.addEventListener('change', (next) => {
      if (next === 'active') reloadFlags();
    });
    return () => {
      subSetup.remove();
      subDevices.remove();
      subApp.remove();
    };
  }, [reloadFlags]);

  const rawAvailability =
    (user as any)?.trainingAvailability ?? (user as any)?.training_availability;

  const setupState = useMemo(
    () =>
      computeWeek1SetupState({
        hasActivitySource,
        hasAnyDevices,
        rawAvailability,
        availabilityConfirmed,
        workoutActionDone,
        activityCount,
        dismissed,
      }),
    [
      hasActivitySource,
      hasAnyDevices,
      rawAvailability,
      availabilityConfirmed,
      workoutActionDone,
      activityCount,
      dismissed,
    ]
  );

  const firstWorkout = useMemo(
    () => pickFirstPlannedWorkout(todayWorkouts, upcomingWeekWorkouts),
    [todayWorkouts, upcomingWeekWorkouts]
  );

  if (!userId || !storageReady || !setupState.visible) {
    return null;
  }

  const handleDismiss = async () => {
    Haptics.selectionAsync();
    track('week1_setup_action', { action: 'dismiss' });
    setDismissed(true);
    await AsyncStorage.setItem(getWeek1DismissedKey(userId), '1').catch(() => {});
  };

  const handleConnectPress = () => {
    Haptics.selectionAsync();
    track('week1_setup_action', { action: 'connect' });
    router.navigate({ pathname: '/(tabs)/profile', params: { subtab: 'connections' } });
  };

  const handleAvailabilityPress = () => {
    Haptics.selectionAsync();
    track('week1_setup_action', { action: 'availability' });
    setAvailabilitySheetOpen(true);
  };

  const markWorkoutStepComplete = async () => {
    setWorkoutActionDone(true);
    await AsyncStorage.setItem(getWeek1WorkoutDoneKey(userId), '1').catch(() => {});
    DeviceEventEmitter.emit(WEEK1_SETUP_EVENT);
  };

  const handleWorkoutPress = async () => {
    Haptics.selectionAsync();
    track('week1_setup_action', { action: 'workout' });

    if (hasAnyDevices && firstWorkout) {
      const sent = await onSendToDevice(firstWorkout);
      if (sent !== false) {
        await markWorkoutStepComplete();
      }
      return;
    }

    if (firstWorkout) {
      onOpenWorkout(firstWorkout);
    } else {
      onOpenWeekPlan();
    }
    await markWorkoutStepComplete();
  };

  const canSendToWatch = Boolean(hasAnyDevices && firstWorkout);

  const stepsMeta: {
    id: Week1SetupStepId;
    number: number;
    done: boolean;
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
    body: string;
    ctaLabel: string;
    onPress: () => void;
    loading?: boolean;
  }[] = [
    {
      id: 'connect',
      number: 1,
      done: setupState.steps.connect,
      icon: 'watch-outline',
      title: t('home.setupStep1Title', 'Connect your watch or Strava'),
      body: t(
        'home.setupStep1Body',
        'Sync workouts and recovery from Garmin, Apple Health, Strava or Suunto so your plan adapts automatically.'
      ),
      ctaLabel: t('home.setupStep1Cta', 'Connect device'),
      onPress: handleConnectPress,
    },
    {
      id: 'availability',
      number: 2,
      done: setupState.steps.availability,
      icon: 'calendar-outline',
      title: t('home.setupStep2Title', 'Set your training & rest days'),
      body: t(
        'home.setupStep2Body',
        'Pick which days you train and which days you rest so rooka builds sessions around your real week.'
      ),
      ctaLabel: t('home.setupStep2Cta', 'Set schedule'),
      onPress: handleAvailabilityPress,
    },
    {
      id: 'workout',
      number: 3,
      done: setupState.steps.workout,
      icon: canSendToWatch ? 'watch-outline' : 'barbell-outline',
      title: t('home.setupStep3Title', 'Get your first workout ready'),
      body: canSendToWatch
        ? t(
            'home.setupStep3BodyDevice',
            'Send your first planned session straight to your watch so intervals guide you on the move.'
          )
        : t(
            'home.setupStep3BodyView',
            'Open your first planned session to check the warm-up, target effort and intervals.'
          ),
      ctaLabel: canSendToWatch
        ? t('home.setupStep3CtaSend', 'Send workout to watch')
        : t('home.setupStep3CtaOpen', 'Open first workout'),
      onPress: handleWorkoutPress,
      loading: canSendToWatch && isSyncingDevice,
    },
  ];

  return (
    <>
      <Animated.View
        layout={reducedMotion ? undefined : LinearTransition.springify().damping(22).stiffness(240)}
      >
        <Card className="p-4">
          {/* Header Row */}
          <View className="flex-row items-center justify-between mb-3">
            <View className="flex-row items-center gap-2 flex-1 mr-2">
              <View className="w-7 h-7 rounded-full bg-theme-accent/15 items-center justify-center">
                <Ionicons name="sparkles-outline" size={14} color={theme.tint} />
              </View>
              <Text className="text-sm font-extrabold text-theme-text" numberOfLines={1}>
                {t('home.setupTitle', 'Week 1 setup')}
              </Text>
              <View className="px-2 py-0.5 rounded-full bg-theme-inset">
                <Text
                  className="text-[11px] font-bold text-theme-muted font-rajdhani"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {t('home.setupProgress', '{done} of {total}', {
                    done: setupState.completedCount,
                    total: setupState.totalCount,
                  })}
                </Text>
              </View>
            </View>

            <Pressable
              hitSlop={10}
              onPress={handleDismiss}
              accessibilityRole="button"
              accessibilityLabel={t('common.close', 'Close')}
              className="w-7 h-7 items-center justify-center rounded-full bg-theme-bg border border-theme-border"
            >
              <Ionicons name="close" size={14} color={theme.textSecondary} />
            </Pressable>
          </View>

          {/* Staged Checklist (Hick's Law: only 1 active expanded step + CTA at a time) */}
          <View className="gap-y-2">
            {stepsMeta.map((step) => {
              const isActive = setupState.activeStep === step.id;

              if (step.done) {
                return (
                  <View
                    key={step.id}
                    className="flex-row items-center gap-2.5 py-1 px-1"
                  >
                    <Ionicons name="checkmark-circle" size={18} color="#10B981" />
                    <Text
                      className="text-xs font-semibold text-theme-muted line-through flex-1"
                      numberOfLines={1}
                    >
                      {step.title}
                    </Text>
                  </View>
                );
              }

              if (isActive) {
                return (
                  <View
                    key={step.id}
                    className="bg-theme-inset rounded-tile p-3 border border-theme-accent/30"
                  >
                    <View className="flex-row items-center gap-2.5">
                      <View className="w-6 h-6 rounded-full bg-theme-accent-strong items-center justify-center">
                        <Text className="text-xs font-extrabold text-white font-rajdhani">
                          {step.number}
                        </Text>
                      </View>
                      <Text className="text-sm font-bold text-theme-text flex-1">
                        {step.title}
                      </Text>
                    </View>

                    <Text className="text-xs text-theme-muted mt-1.5 leading-relaxed">
                      {step.body}
                    </Text>

                    <Button
                      size="md"
                      variant="primary"
                      label={step.ctaLabel}
                      isLoading={step.loading}
                      leftIcon={<Ionicons name={step.icon} size={16} color="#FFFFFF" />}
                      onPress={step.onPress}
                      className="mt-3"
                    />
                  </View>
                );
              }

              // Upcoming / queued step: compact, calm, no competing CTA
              return (
                <View
                  key={step.id}
                  className="flex-row items-center gap-2.5 py-1 px-1 opacity-60"
                >
                  <View className="w-5 h-5 rounded-full border border-theme-border items-center justify-center">
                    <Text className="text-[11px] font-bold text-theme-muted font-rajdhani">
                      {step.number}
                    </Text>
                  </View>
                  <Text className="text-xs font-semibold text-theme-muted flex-1" numberOfLines={1}>
                    {step.title}
                  </Text>
                </View>
              );
            })}
          </View>
        </Card>
      </Animated.View>

      <BottomSheetModal
        visible={availabilitySheetOpen}
        onClose={() => setAvailabilitySheetOpen(false)}
        header={
          <View className="pb-3">
            <Text className="text-lg font-extrabold text-theme-text">
              {t('home.setupAvailabilitySheetTitle', 'Your training week')}
            </Text>
          </View>
        }
      >
        <WeeklyAvailabilityCard
          embedded
          onConfirmed={() => {
            setAvailabilityConfirmed(true);
            setAvailabilitySheetOpen(false);
          }}
        />
      </BottomSheetModal>
    </>
  );
}

export default HomeWeek1SetupCard;
