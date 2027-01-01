/// <reference types="node" />
// Run: npx sucrase-node src/utils/__tests__/recoveryMetric.test.ts
import assert from 'assert';
import { mergeBiometrics, napLabel, summarizeRecoveryMetric } from '../recoveryMetric';

// Rutger's own nights from 26 Nov to 3 Dec 2026 (Garmin RMSSD, resting HR, sleep minutes).
const rows = [
  ['2026-11-26', 83, 48, 411], ['2026-11-27', 92, 49, 530], ['2026-11-28', 83, 49, 408], ['2026-11-29', 84, 51, 427],
  ['2026-11-30', 89, 46, 331], ['2026-12-01', 89, 50, 501], ['2026-12-02', 73, 52, 375], ['2026-12-03', 93, 51, 423],
].map(([date, hrv, rhr, sleep]) => ({ date, hrv_rmssd: hrv, resting_hr: rhr, sleep_minutes: sleep } as any));

// The same "today" twice, and a partial today row that must not wipe yesterday's values.
const merged = mergeBiometrics(rows.slice(0, 7), { date: '2026-12-03', hrv_rmssd: 93, resting_hr: 51, sleep_minutes: 423 } as any);
assert.strictEqual(merged.length, 8);
assert.strictEqual(merged[7].hrv_rmssd, 93);
const partial = mergeBiometrics(rows, { date: '2026-12-03', resting_hr: 51 } as any);
assert.strictEqual(partial[7].hrv_rmssd, 93, 'an empty field in today keeps the stored value');

const hrv = summarizeRecoveryMetric(merged, 'hrv', 'garmin');
assert.strictEqual(hrv.latest, 93);
assert.strictEqual(Math.round(hrv.normal!), 85, 'average of the 7 nights before');
assert.strictEqual(Math.round(hrv.delta!), 8, 'the same +8 the Home tile shows');
assert.strictEqual(hrv.verdict, 'normal', '+9.8% is just inside the normal range (prime from +10%)');
assert.strictEqual(hrv.points.length, 8);

// 2 December: the 73 that Progress showed, against the 6 nights before.
const dec2 = summarizeRecoveryMetric(rows.slice(0, 7), 'hrv', 'garmin');
assert.strictEqual(dec2.latest, 73);
assert.strictEqual(dec2.verdict, 'below', '73 is 16% under 86.7');

const rhr = summarizeRecoveryMetric(merged, 'rhr', 'garmin');
assert.strictEqual(Math.round(rhr.delta!), 2, 'the same +2 the Home tile shows');
assert.strictEqual(rhr.verdict, 'normal');
assert.strictEqual(summarizeRecoveryMetric([...rows.slice(0, 7), { date: '2026-12-03', resting_hr: 53 } as any], 'rhr', null).verdict, 'above');

const sleep = summarizeRecoveryMetric(merged, 'sleep', 'garmin');
assert.strictEqual(Math.round(sleep.delta!), -3, 'the same -3m the Home tile shows');
assert.strictEqual(sleep.verdict, 'normal');
assert.strictEqual(summarizeRecoveryMetric([...rows.slice(0, 7), { date: '2026-12-03', sleep_minutes: 360 } as any], 'sleep', null).verdict, 'below');

// Apple HRV (SDNN) is a different number: it never mixes with Garmin's.
const apple = summarizeRecoveryMetric([{ date: '2026-12-01', hrv_sdnn: 45 } as any, { date: '2026-12-02', hrv_rmssd: 80 } as any], 'hrv', 'apple');
assert.deepStrictEqual(apple.points.map((p) => p.val), [45]);
assert.strictEqual(apple.verdict, null, 'one reading: no normal yet');

// Naps: next to the night, never in it.
const napDays = [{ date: '2026-12-02', sleep_minutes: 400, nap_minutes: 65 }, { date: '2026-12-03', sleep_minutes: 420, nap_minutes: 25 }, { date: '2026-12-04', sleep_minutes: 430, nap_minutes: 0 }] as any;
assert.deepStrictEqual(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', null].map((d) => napLabel(napDays, d)), ['1h 05m', '25m', null, null, null]);
assert.strictEqual(summarizeRecoveryMetric(napDays.slice(0, 2), 'sleep', null).latest, 420, 'a nap is not added to the night');
console.log('✅ recoveryMetric: merge, normal, delta and verdict match the tiles');
