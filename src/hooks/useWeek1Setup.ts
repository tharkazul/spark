import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';

import { useUser } from '../context/UserStore';
import {
  computeWeek1SetupState,
  getWeek1AvailabilityConfirmedKey,
  getWeek1DismissedKey,
  getWeek1WorkoutDoneKey,
  WEEK1_SETUP_EVENT,
} from '../utils/week1Setup';
import { useActivitySources } from './useActivitySources';

/**
 * Where the athlete is in the Week 1 setup. Used by the setup card on Today, and by other
 * prompts that stay quiet while that card is up, so day 1 asks for one thing in one place.
 */
export function useWeek1Setup({ hasAnyDevices, activityCount }: { hasAnyDevices: boolean; activityCount: number }) {
  const { user } = useUser();
  const { hasActivitySource } = useActivitySources();
  const userId = user?.id;

  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [availabilityConfirmed, setAvailabilityConfirmed] = useState(false);
  const [workoutActionDone, setWorkoutActionDone] = useState(false);

  const reload = useCallback(async () => {
    if (!userId) {
      setReady(false);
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
      setReady(true);
    }
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
    const subSetup = DeviceEventEmitter.addListener(WEEK1_SETUP_EVENT, reload);
    const subDevices = DeviceEventEmitter.addListener('connectedDevicesChanged', reload);
    const subApp = AppState.addEventListener('change', (next) => {
      if (next === 'active') reload();
    });
    return () => {
      subSetup.remove();
      subDevices.remove();
      subApp.remove();
    };
  }, [reload]);

  const rawAvailability = (user as any)?.trainingAvailability ?? (user as any)?.training_availability;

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
    [hasActivitySource, hasAnyDevices, rawAvailability, availabilityConfirmed, workoutActionDone, activityCount, dismissed]
  );

  const dismiss = useCallback(async () => {
    if (!userId) return;
    setDismissed(true);
    await AsyncStorage.setItem(getWeek1DismissedKey(userId), '1').catch(() => {});
    DeviceEventEmitter.emit(WEEK1_SETUP_EVENT);
  }, [userId]);

  const completeWorkoutStep = useCallback(async () => {
    if (!userId) return;
    setWorkoutActionDone(true);
    await AsyncStorage.setItem(getWeek1WorkoutDoneKey(userId), '1').catch(() => {});
    DeviceEventEmitter.emit(WEEK1_SETUP_EVENT);
  }, [userId]);

  return {
    /** False until the saved answers are read: nothing should show before that. */
    ready: Boolean(userId) && ready,
    setupState,
    dismiss,
    completeWorkoutStep,
    confirmAvailability: useCallback(() => setAvailabilityConfirmed(true), []),
  };
}
