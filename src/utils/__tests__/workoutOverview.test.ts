/// <reference types="node" />
// The workout page's numbers, sections, ranges and swim gear (ROO-71, ROO-73, ROO-74).
// Run: npx sucrase-node src/utils/__tests__/workoutOverview.test.ts
import assert from 'assert';
import { rangeText, targetText } from '../stepText';
import { basisLines, groupSteps, isTimeEstimated, needsZones, ownRanges, plannedMetres, sessionIntensity, swimGear } from '../workoutOverview';
import type { WorkoutStep } from '../../types/plan';

const ok = (label: string) => console.log(`✅ ${label}`);
const t = (key: string, p?: any) => (p ? `${key} ${Object.values(p).join(' ')}` : key);
const min = (type: WorkoutStep['type'], v: number, zone?: number): WorkoutStep => ({
  type, condition_type: 'time', condition_value: v, ...(zone ? { target_type: 'heart.rate.zone', zone } : { target_type: 'no.target' }),
});
const m = (type: WorkoutStep['type'], v: number, exerciseName?: string): WorkoutStep => ({ type, condition_type: 'distance', condition_value: v, target_type: 'no.target', exerciseName });
const rest = (sec: number): WorkoutStep => ({ type: 'rest', condition_type: 'time_sec', condition_value: sec });
const repeat = (iterations: number, ...steps: WorkoutStep[]): WorkoutStep => ({ type: 'repeat', iterations, steps });

const run = [min('warmup', 5), min('interval', 18, 2), repeat(4, { ...min('interval', 20), condition_type: 'time_sec' }, rest(40)), min('cooldown', 3)];
assert.deepStrictEqual(groupSteps(run).map((s) => [s.kind, s.steps.length, s.zone]), [['warmup', 1, 2], ['main', 2, 3], ['cooldown', 1, 1]]);
assert.deepStrictEqual(groupSteps([min('warmup', 5)]).map((s) => s.kind), ['warmup']);
const later = groupSteps([min('interval', 5), min('warmup', 5), min('interval', 5)]);
assert.deepStrictEqual(later.map((s) => [s.kind, s.steps.length]), [['main', 3]], 'every step once, in order');
ok('Steps fall into warm-up, main set and cool-down');

const swim = [m('warmup', 200), repeat(4, m('interval', 25, 'Catch-up drill with fins'), m('interval', 25), rest(20)), repeat(8, m('interval', 100, 'Freestyle'), rest(15)), m('cooldown', 100)];
assert.strictEqual(plannedMetres(swim, 'Swim'), 1300);
assert.strictEqual(plannedMetres([min('warmup', 5), m('interval', 400)], 'SWIM'), null, 'a timed part would make the total too short');
assert.strictEqual(plannedMetres([min('warmup', 10), repeat(5, m('interval', 1000)), min('cooldown', 5)], 'RUN'), 5000);
assert.strictEqual(plannedMetres(run, 'RUN'), null);
assert.ok(isTimeEstimated(swim) && !isTimeEstimated(run));
ok('Distance only when the steps have it; a length worked out from metres is an estimate');

assert.deepStrictEqual(swimGear(swim, 'Pop a pull buoy between your thighs. No paddles today.', 'Swim'), ['SWIM_PULL_BUOY', 'SWIM_FINS']);
assert.deepStrictEqual(swimGear(run, 'Bring fins', 'Run'), []);
ok("Gear from the steps and from the coach's note, only for swims");

assert.strictEqual(sessionIntensity(run, 'RUN'), 'easy');
assert.strictEqual(sessionIntensity([min('warmup', 10, 2), repeat(4, min('interval', 4, 5), min('recovery', 3, 1))], 'RUN'), 'hard');
assert.strictEqual(sessionIntensity([min('interval', 20, 3)], 'BIKE'), 'moderate');
assert.strictEqual(sessionIntensity(swim, 'SWIM'), null, 'no zones to go by');
assert.strictEqual(sessionIntensity(run, 'STRENGTH'), null);
ok('Intensity from real targets only');

const zones: any = {
  hrZones: [{ zone: 1, min: 92, max: 110 }, { zone: 2, min: 110, max: 129 }], hrBasis: { kind: 'age', value: 184 },
  powerZones: [{ zone: 1, min: 0, max: 138 }, { zone: 2, min: 138, max: 188 }, { zone: 7, min: 375, max: null }], powerBasis: { kind: 'ftp', value: 250 },
};
const ranges = ownRanges(zones);
assert.strictEqual(targetText(min('interval', 18, 2), t, ranges), 'Z2 · 110–129 bpm');
assert.strictEqual(targetText(min('interval', 18, 5), t, ranges), 'stepCard.hrZone 5', 'a zone the table lacks');
assert.strictEqual(targetText(min('interval', 18, 2), t, ownRanges(null)), 'stepCard.hrZone 2');
assert.strictEqual(targetText(min('interval', 18, 2), t, ownRanges({ ...zones, hrBasis: null })), 'stepCard.hrZone 2', 'a stand-in is not quoted');
assert.strictEqual(targetText(min('interval', 18, 2), t, ownRanges({ ...zones, hrBasis: undefined })), 'stepCard.hrZone 2', 'an older server');
assert.deepStrictEqual([1, 2, 7].map((z) => rangeText(ranges.power, z, 'W')), ['< 138 W', '138–188 W', '> 375 W']);
assert.deepStrictEqual(basisLines(run, zones), [{ key: 'basisHrAge', value: 184 }]);
assert.deepStrictEqual(basisLines([{ type: 'interval', target_type: 'power.zone', zone: 2 }], zones), [{ key: 'basisFtp', value: 250 }]);
assert.deepStrictEqual(basisLines(swim, zones), []);
assert.ok(needsZones(run) && !needsZones(swim));
ok("The athlete's own range next to the zone, and what it is based on");

const css: any = { paceZones: [{ zone: 1, min: 130, max: null }, { zone: 4, min: 106, max: 112 }, { zone: 5, min: 0, max: 106 }], paceBasis: { kind: 'css', value: 108 } };
const cssSet: WorkoutStep[] = [repeat(8, { ...m('interval', 100), target_type: 'pace.exact', target_value: '1:48' }, rest(15))];
const paceZone = (zone: number): WorkoutStep => ({ type: 'interval', target_type: 'pace.zone', zone });
assert.strictEqual(targetText(cssSet[0].steps![0], t, ownRanges(css)), 'Z4 · 1:48 /100 m');
assert.strictEqual(targetText(cssSet[0].steps![0], t, ownRanges(null)), 'stepCard.paceValue 1:48');
assert.deepStrictEqual([1, 4, 5].map((z) => targetText(paceZone(z), t, ownRanges(css))), ['Z1 · > 2:10 /100 m', 'Z4 · 1:52–1:46 /100 m', 'Z5 · < 1:46 /100 m']);
assert.strictEqual(targetText(paceZone(3), t, ownRanges(null)), 'stepCard.paceZone 3');
assert.deepStrictEqual(basisLines(cssSet, css), [{ key: 'basisCss', value: '1:48' }]);
assert.deepStrictEqual(basisLines([paceZone(4)], { ...css, paceBasis: { kind: 'threshold_pace', value: 300 } }), [{ key: 'basisThresholdPace', value: '5:00' }]);
assert.ok(needsZones(cssSet));
assert.strictEqual(sessionIntensity(cssSet, 'SWIM', css), 'hard');
ok('Pace zones: the zone of an exact pace, the range of a pace zone, and its threshold');
