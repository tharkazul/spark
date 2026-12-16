import assert from 'assert';
import { addDaysYYYYMMDD, shiftPlanWindowForwardOneDay } from '../../utils/planShift';
import type { PlannedWorkout } from '../../types/plan';

console.log('⏩ Running planShift unit tests...\n');

// 1. Calendar day math handles month, leap-year, and DST boundaries cleanly
{
  assert.strictEqual(addDaysYYYYMMDD('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(addDaysYYYYMMDD('2028-02-28', 1), '2028-02-29');
  assert.strictEqual(addDaysYYYYMMDD('2026-10-25', 1), '2026-10-26'); // EU autumn DST day
  console.log('  ✅ 1. addDaysYYYYMMDD handles year, leap-year, and DST transitions');
}

// 2. shiftPlanWindowForwardOneDay shifts [fromDate .. fromDate + 6 days] and leaves outside rows intact
{
  const plan: PlannedWorkout[] = [
    { id: 1, date: '2026-12-13', sport: 'Run', title: 'Yesterday', description: 'Yesterday', target_rooka: 40 },
    { id: 2, date: '2026-12-14', sport: 'Run', title: 'Today', description: 'Today', target_rooka: 40 },
    { id: 3, date: '2026-12-20', sport: 'Bike', title: 'Day +6', description: 'Day +6', target_rooka: 50 },
    { id: 4, date: '2026-12-21', sport: 'Swim', title: 'Day +7 (outside window)', description: 'Day +7', target_rooka: 35 },
  ];

  const shifted = shiftPlanWindowForwardOneDay(plan, '2026-12-14');
  assert.deepStrictEqual(
    shifted.map((w) => [w.id, w.date]),
    [
      [1, '2026-12-13'],
      [2, '2026-12-15'],
      [3, '2026-12-21'],
      [4, '2026-12-21'],
    ]
  );
  console.log('  ✅ 2. shiftPlanWindowForwardOneDay matches server push-forward window');
}

console.log('\n🎉 All planShift unit tests passed!\n');
