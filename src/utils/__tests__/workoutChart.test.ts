/// <reference types="node" />
// The workout intensity chart (ROO-65): width is time, height and colour are the zone.
// Run: npx sucrase-node src/utils/__tests__/workoutChart.test.ts
import assert from 'assert';
import { axisMinutes, blockIndexAt, buildChartBlocks, drawnZone, countExercises, needsOwnZones, stepZone } from '../workoutChart';
import type { WorkoutStep } from '../../types/plan';

const ok = (label: string) => console.log(`✅ ${label}`);
const min = (type: WorkoutStep['type'], value: number, zone?: number): WorkoutStep => ({
  type,
  condition_type: 'time',
  condition_value: value,
  ...(zone ? { target_type: 'heart.rate.zone', zone } : { target_type: 'no.target' }),
});
const fourByFour = (zone: number): WorkoutStep[] => [
  min('warmup', 12, 2),
  { type: 'repeat', iterations: 4, steps: [min('interval', 4, zone), min('recovery', 3, 1)] },
  min('cooldown', 8, 1),
];

const z5 = buildChartBlocks(fourByFour(5), 'RUN');
assert.strictEqual(z5.length, 10);
assert.strictEqual(z5.reduce((s, b) => s + b.seconds, 0), 48 * 60);
assert.deepStrictEqual(z5[3].round, { n: 2, of: 4 });
assert.strictEqual(z5[3].start, 19 * 60);
assert.ok(z5[1].height > buildChartBlocks(fourByFour(3), 'RUN')[1].height);
ok('4 × 4 in Z5 stands higher than 4 × 4 in Z3, every round drawn');

const plain = buildChartBlocks([min('warmup', 5), min('interval', 5), min('recovery', 5), min('rest', 5), min('cooldown', 5)], 'SWIM');
assert.deepStrictEqual(plain.map((b) => b.zone), [2, 3, 1, 1, 1]);
assert.ok(plain.every((b) => b.estimated) && z5.every((b) => !b.estimated));
assert.strictEqual(plain[1].height, buildChartBlocks(fourByFour(3), 'RUN')[1].height, 'same height, same zone, same colour');
assert.ok(plain[3].height < plain[2].height, 'standing rest is lower than easy moving');
assert.strictEqual(drawnZone(fourByFour(5)[1]), 5, 'a repeat takes the zone of its hardest step');
ok('Without a target: the usual zone for the step, marked as an estimate');

const powerZones = [
  { zone: 1, min: 0, max: 137 }, { zone: 2, min: 138, max: 187 }, { zone: 3, min: 188, max: 224 },
  { zone: 4, min: 225, max: 262 }, { zone: 5, min: 263, max: 300 }, { zone: 6, min: 301, max: 375 }, { zone: 7, min: 376, max: null },
];
const paceZones = [
  { zone: 1, min: 130, max: null }, { zone: 2, min: 119, max: 130 }, { zone: 3, min: 112, max: 119 },
  { zone: 4, min: 106, max: 112 }, { zone: 5, min: 0, max: 106 },
];
const zones = { powerZones, paceZones };
const power = (target_value: string): WorkoutStep => ({ type: 'interval', target_type: 'power.exact', target_value });
assert.strictEqual(stepZone(power('250'), zones), 4);
assert.strictEqual(stepZone(power('240-260 W'), zones), 4);
assert.strictEqual(stepZone(power('187.5'), zones), 2);
assert.strictEqual(stepZone(power('400'), zones), 5);
assert.strictEqual(stepZone(power('250'), null), null);
assert.strictEqual(stepZone(power('90%'), zones), null);
const pace = (target_value: string): WorkoutStep => ({ type: 'interval', target_type: 'pace.exact', target_value });
assert.deepStrictEqual(
  ['2:20', '2:10', '1:59', '1:52', '1:48', '1:46', '1:45', '1:46-1:50/100m'].map((v) => stepZone(pace(v), zones)),
  [1, 2, 3, 4, 4, 4, 5, 4]
);
assert.strictEqual(stepZone(pace('1:48'), { powerZones }), null, 'no threshold, no zone');
assert.strictEqual(stepZone(pace('easy'), zones), null);
assert.strictEqual(needsOwnZones([{ type: 'repeat', iterations: 8, steps: [pace('1:48')] }]), true);
assert.strictEqual(stepZone({ type: 'interval', target_type: 'power.zone', zone: 7 }), 5);
assert.strictEqual(needsOwnZones([{ type: 'repeat', iterations: 2, steps: [power('250')] }]), true);
assert.strictEqual(needsOwnZones(fourByFour(5)), false);
ok("Exact power and exact pace land in the athlete's own zone");

const swim = buildChartBlocks([{ type: 'repeat', iterations: 8, steps: [{ type: 'interval', condition_type: 'distance', condition_value: 25 }, { type: 'rest', condition_type: 'time_sec', condition_value: 20 }] }], 'SWIM');
assert.strictEqual(swim.length, 16);
assert.strictEqual(swim[0].seconds, 27);
assert.strictEqual(buildChartBlocks([{ type: 'interval' }], 'RUN')[0].seconds, 60);
ok('Short reps in metres and open steps get a width');

for (let m = 1; m <= 600; m++) {
  const ticks = axisMinutes(m * 60);
  assert.ok(ticks.length <= 6 && ticks[0] === 0 && ticks[ticks.length - 1] <= m, `axis at ${m} min`);
}
assert.deepStrictEqual(axisMinutes(48 * 60), [0, 10, 20, 30, 40]);
assert.strictEqual(blockIndexAt(z5, 0), 0);
assert.strictEqual(blockIndexAt(z5, 12 * 60), 1);
assert.strictEqual(blockIndexAt(z5, 1e6), 9);
ok('Axis and tapping');

const lift = (exerciseName: string): WorkoutStep => ({ type: 'interval', condition_type: 'reps', condition_value: 10, exerciseName });
assert.strictEqual(countExercises([{ type: 'repeat', iterations: 3, steps: [lift('Squat'), min('rest', 1)] }, lift('Plank'), lift('squat ')]), 2);
ok('Strength counts exercises, not sets or rests');
