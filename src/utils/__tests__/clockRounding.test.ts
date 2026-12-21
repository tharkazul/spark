/// <reference types="node" />
// Paces and durations round the whole value first, then split it: 119.7 s per 100 m is 2:00,
// never 1:60 (ROO-43: a swim in the feed showed "1:60 /100m").
// Run: npx sucrase-node src/utils/__tests__/clockRounding.test.ts
import assert from 'assert';
import { getPaceParts } from '../paceFormat';
import { formatPace, formatSwimPace } from '../format';
import { formatPace as normalizerPace, formatDuration } from '../../api/activityNormalizer';
import { formatHours, formatRaceTime } from '../../components/goal/seasonFormat';

const ok = (label: string) => console.log(`✅ ${label}`);

// The swim from the report: 41:21 over 2.07 km = 119.86 s per 100 m.
assert.deepStrictEqual(getPaceParts(2.07, 41 + 21 / 60, 'Swim'), { value: '2:00', unit: '/100m', label: 'PACE' });
assert.strictEqual(getPaceParts(1, 1199, 'Swim', undefined, true)!.value, '2:00'); // 1199 s per km = 119.9 s per 100 m
assert.strictEqual(getPaceParts(1, 359.7, 'Run', undefined, true)!.value, '6:00');
assert.strictEqual(getPaceParts(1, 359.4, 'Run', undefined, true)!.value, '5:59');
assert.strictEqual(getPaceParts(1, 345, 'Run', undefined, true)!.value, '5:45');
ok('Feed and activity cards: 119.86 s/100 m is 2:00, 359.7 s/km is 6:00');

assert.strictEqual(formatSwimPace(119.9), '2:00 /100m');
assert.strictEqual(formatPace(359.7 / 60), '6:00 /km');
assert.strictEqual(normalizerPace(41 + 21 / 60, 2.07, 'SWIM'), '2:00 /100m');
assert.strictEqual(normalizerPace(5.995, 1, 'RUN'), '6:00 /km');
assert.strictEqual(normalizerPace(32 + 26 / 60, 5.08, 'RUN'), '6:23 /km');
ok('Activity detail paces carry 60 seconds into the next minute');

assert.strictEqual(formatDuration(119.6), '2h 0m');
assert.strictEqual(formatDuration(59.7), '1h 0m');
assert.strictEqual(formatDuration(45.2), '45m');
assert.strictEqual(formatHours(299.7), '5:00');
assert.strictEqual(formatHours(90), '1:30');
assert.strictEqual(formatRaceTime(2519.6), '42:00');
assert.strictEqual(formatRaceTime(3599.7), '1:00:00');
assert.strictEqual(formatRaceTime(2481), '41:21');
ok('Durations and race times carry 60 into the next unit');

// Sweep: no pace between 1:00 and 30:00 per unit, in tenths of a second, ever shows :60.
for (let tenths = 600; tenths <= 18000; tenths++) {
  const sec = tenths / 10;
  const swim = getPaceParts(1, sec * 10, 'Swim', undefined, true)!.value; // sec per 100 m
  const run = getPaceParts(1, sec, 'Run', undefined, true)!.value; // sec per km
  assert.ok(!/:60$/.test(swim) && !/:60$/.test(run), `${sec}s -> ${swim} / ${run}`);
  assert.ok(!/:60 /.test(formatSwimPace(sec)), `formatSwimPace ${sec}`);
  assert.ok(!/:60/.test(normalizerPace(sec / 60, 1, 'RUN')), `normalizer run ${sec}`);
  assert.ok(!/:60/.test(normalizerPace(sec / 60, 0.1, 'SWIM')), `normalizer swim ${sec}`);
  assert.ok(!/:60/.test(formatRaceTime(sec * 10)), `race time ${sec * 10}`);
}
ok('No pace or time from 1:00 to 30:00 ever shows :60');
console.log('🎉 Clock rounding tests passed');
