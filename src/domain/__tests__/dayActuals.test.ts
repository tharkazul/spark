import assert from 'assert';
import {
  formatActualSummary,
  getVisibleDayActivities,
  isRestDayHonored,
  matchDayActivities,
} from '../../utils/dayActuals';
import type { Activity } from '../../types/activity';

const makeAct = (overrides: Partial<Activity>): Activity => ({
  id: 1,
  name: 'Morning Run',
  sport_type: 'Run',
  distance_km: 3.1,
  moving_time_min: 18,
  average_heartrate: 142,
  rooka_score: 20,
  start_date: '2026-12-07T08:00:00Z',
  start_date_local: '2026-12-07T09:00:00',
  ...overrides,
});

console.log('🏃 Running dayActuals unit tests...\n');

// 1. Cut-short planned 4x4 Norwegian run matches its planned workout and exposes actuals
{
  const planned = [{ id: 'w1', type: 'RUN', sport: 'Run' }];
  const acts = getVisibleDayActivities([makeAct({ id: 101, name: '4x4 cut short', moving_time_min: 18, distance_km: 3.1 })], '2026-12-07');
  const { matchedByWorkoutId, unplannedActivities } = matchDayActivities(planned, acts);
  assert.strictEqual(matchedByWorkoutId.w1?.id, 101, 'Cut-short run matches planned 4x4 workout');
  assert.strictEqual(unplannedActivities.length, 0, 'Matched run is not duplicated in unplannedActivities');

  const summary = formatActualSummary(matchedByWorkoutId.w1);
  assert.strictEqual(summary.durationText, '18 min');
  assert.strictEqual(summary.distanceText, '3.1 km');
  assert.strictEqual(summary.hrText, '142 bpm');
  assert.strictEqual(summary.rookaScore, 20);
  assert.ok(summary.paceText && summary.paceText.includes('/km'), `Expected /km pace, got ${summary.paceText}`);
  console.log('✅ Test 1 Passed: Cut-short planned run matches workout and formats actual metrics');
}

// 2. Rest day with a logged activity is NOT honored and surfaces the activity as unplanned
{
  const restPlan = [{ id: 'r1', type: 'REST', sport: 'Rest' }];
  const jog = makeAct({ id: 202, name: 'Easy Jog', sport_type: 'Run', moving_time_min: 22, distance_km: 3.5 });
  const { matchedByWorkoutId, unplannedActivities } = matchDayActivities(restPlan, [jog]);
  assert.strictEqual(Object.keys(matchedByWorkoutId).length, 0);
  assert.strictEqual(unplannedActivities.length, 1);
  assert.strictEqual(unplannedActivities[0].id, 202);

  assert.strictEqual(
    isRestDayHonored({ isPast: true, isToday: false, workouts: restPlan, loggedActivities: [jog] }),
    false,
    'Rest day with a logged run must NOT be honored',
  );
  assert.strictEqual(
    isRestDayHonored({ isPast: true, isToday: false, workouts: restPlan, loggedActivities: [] }),
    true,
    'Past rest day with zero logged activities IS honored',
  );
  assert.strictEqual(
    isRestDayHonored({ isPast: false, isToday: true, workouts: restPlan, loggedActivities: [] }),
    false,
    'Today rest day is still in progress, not honored yet',
  );
  console.log('✅ Test 2 Passed: Rest day honored logic rejects days with logged activities');
}

// 3. Planned Bike + actual Bike + unplanned Strength separates matched and unplanned cleanly
{
  const planned = [{ id: 'b1', type: 'BIKE', sport: 'Bike' }];
  const ride = makeAct({ id: 301, name: 'Zone 2 Ride', sport_type: 'Ride', moving_time_min: 60, distance_km: 30, average_power_w: 210 });
  const gym = makeAct({ id: 302, name: 'Upper Body', sport_type: 'WeightTraining', moving_time_min: 40, distance_km: 0 });
  const hiddenDup = makeAct({ id: 303, name: 'Apple Watch Dup', sport_type: 'Ride', is_hidden: 1 });
  const visible = getVisibleDayActivities([ride, gym, hiddenDup], '2026-12-07');
  assert.strictEqual(visible.length, 2, 'Hidden duplicate activity is excluded');

  const { matchedByWorkoutId, unplannedActivities } = matchDayActivities(planned, visible);
  assert.strictEqual(matchedByWorkoutId.b1?.id, 301);
  assert.strictEqual(unplannedActivities.length, 1);
  assert.strictEqual(unplannedActivities[0].id, 302);
  const bikeSummary = formatActualSummary(ride);
  assert.strictEqual(bikeSummary.powerText, '210 W');
  assert.ok(bikeSummary.paceText && bikeSummary.paceText.includes('km/h'));
  console.log('✅ Test 3 Passed: Planned + extra unplanned sessions separate cleanly and ignore hidden duplicates');
}

// 4. Two runs on a day with 1 planned run: longest matches planned, second shows as unplanned
{
  const planned = [{ id: 'w1', type: 'RUN', sport: 'Run' }];
  const warmup = makeAct({ id: 401, name: 'Warmup', moving_time_min: 10, distance_km: 1.5 });
  const mainRun = makeAct({ id: 402, name: 'Main Run', moving_time_min: 45, distance_km: 8.5 });
  const { matchedByWorkoutId, unplannedActivities } = matchDayActivities(planned, [warmup, mainRun]);
  assert.strictEqual(matchedByWorkoutId.w1?.id, 402, 'Longer run matches planned workout');
  assert.strictEqual(unplannedActivities.length, 1);
  assert.strictEqual(unplannedActivities[0].id, 401);
  console.log('✅ Test 4 Passed: Multiple sessions of the same sport match the primary one and keep extras visible');
}

console.log('\n🎉 All dayActuals unit tests passed!');
