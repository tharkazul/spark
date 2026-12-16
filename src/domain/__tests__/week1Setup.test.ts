import assert from 'assert';
import {
  computeWeek1SetupState,
  isAvailabilityCustomized,
  pickFirstPlannedWorkout,
} from '../../utils/week1Setup';
import type { WorkoutItem } from '../../types/dashboard';

console.log('🧭 Running week1Setup unit tests...\n');

const default7x60 = {
  Mon: { available: true, maxMinutes: 60 },
  Tue: { available: true, maxMinutes: 60 },
  Wed: { available: true, maxMinutes: 60 },
  Thu: { available: true, maxMinutes: 60 },
  Fri: { available: true, maxMinutes: 60 },
  Sat: { available: true, maxMinutes: 60 },
  Sun: { available: true, maxMinutes: 60 },
};

// 1. Untouched 7x60m default from OnboardingWizard is NOT treated as customized
{
  assert.strictEqual(isAvailabilityCustomized(null), false);
  assert.strictEqual(isAvailabilityCustomized(undefined), false);
  assert.strictEqual(isAvailabilityCustomized(default7x60), false);
  assert.strictEqual(isAvailabilityCustomized(JSON.stringify(default7x60)), false);
  console.log('  ✅ 1. Untouched 7x60m onboarding availability is recognized as unconfirmed');
}

// 2. Any rest day or custom duration counts as customized availability
{
  const withRestDay = { ...default7x60, Mon: { available: false, maxMinutes: 0 } };
  const withLongSaturday = { ...default7x60, Sat: { available: true, maxMinutes: 90 } };
  assert.strictEqual(isAvailabilityCustomized(withRestDay), true);
  assert.strictEqual(isAvailabilityCustomized(JSON.stringify(withLongSaturday)), true);
  console.log('  ✅ 2. Custom rest days or non-60m windows mark availability complete');
}

// 3. Cold-start athlete stages focus sequentially (Hick's Law: 1 active step at a time)
{
  const step1 = computeWeek1SetupState({
    hasActivitySource: false,
    hasAnyDevices: false,
    rawAvailability: default7x60,
    availabilityConfirmed: false,
    workoutActionDone: false,
    activityCount: 0,
    dismissed: false,
  });
  assert.strictEqual(step1.visible, true);
  assert.strictEqual(step1.activeStep, 'connect');
  assert.strictEqual(step1.completedCount, 0);

  const step2 = computeWeek1SetupState({
    hasActivitySource: true,
    hasAnyDevices: true,
    rawAvailability: default7x60,
    availabilityConfirmed: false,
    workoutActionDone: false,
    activityCount: 0,
    dismissed: false,
  });
  assert.strictEqual(step2.visible, true);
  assert.strictEqual(step2.activeStep, 'availability');
  assert.strictEqual(step2.completedCount, 1);

  const step3 = computeWeek1SetupState({
    hasActivitySource: true,
    hasAnyDevices: true,
    rawAvailability: default7x60,
    availabilityConfirmed: true,
    workoutActionDone: false,
    activityCount: 0,
    dismissed: false,
  });
  assert.strictEqual(step3.visible, true);
  assert.strictEqual(step3.activeStep, 'workout');
  assert.strictEqual(step3.completedCount, 2);

  const finished = computeWeek1SetupState({
    hasActivitySource: true,
    hasAnyDevices: true,
    rawAvailability: default7x60,
    availabilityConfirmed: true,
    workoutActionDone: true,
    activityCount: 0,
    dismissed: false,
  });
  assert.strictEqual(finished.visible, false);
  assert.strictEqual(finished.allDone, true);
  assert.strictEqual(finished.activeStep, null);
  console.log('  ✅ 3. Sequential step staging (connect -> availability -> workout -> auto-hide) works');
}

// 4. Existing active athletes (watch connected + >=3 synced workouts) auto-graduate without nagging
{
  const veteran = computeWeek1SetupState({
    hasActivitySource: true,
    hasAnyDevices: true,
    rawAvailability: default7x60,
    availabilityConfirmed: false,
    workoutActionDone: false,
    activityCount: 5,
    dismissed: false,
  });
  assert.strictEqual(veteran.hasGraduated, true);
  assert.strictEqual(veteran.visible, false);
  console.log('  ✅ 4. Veteran athletes with connected source and >=3 activities auto-graduate');
}

// 5. Dismissed state hides the card immediately
{
  const dismissed = computeWeek1SetupState({
    hasActivitySource: false,
    hasAnyDevices: false,
    rawAvailability: default7x60,
    availabilityConfirmed: false,
    workoutActionDone: false,
    activityCount: 0,
    dismissed: true,
  });
  assert.strictEqual(dismissed.visible, false);
  console.log('  ✅ 5. Explicit dismissal hides the card');
}

// 6. pickFirstPlannedWorkout prefers today's active workout and falls back to upcoming week workout on rest days
{
  const makeWorkout = (id: string, type: any, isCompleted = false): WorkoutItem => ({
    id,
    day: 'MON',
    type,
    title: id,
    duration: '45 min',
    rookaPoints: 40,
    isCompleted,
    isStructured: true,
  });

  const todayRest = [makeWorkout('rest-1', 'REST')];
  const week = [makeWorkout('rest-1', 'REST'), makeWorkout('tue-run', 'RUN')];
  assert.strictEqual(pickFirstPlannedWorkout(todayRest, week)?.id, 'tue-run');

  const todayRun = [makeWorkout('mon-run', 'RUN')];
  assert.strictEqual(pickFirstPlannedWorkout(todayRun, week)?.id, 'mon-run');
  console.log('  ✅ 6. pickFirstPlannedWorkout handles active days and rest-day lookahead');
}

console.log('\n🎉 All week1Setup unit tests passed!\n');
