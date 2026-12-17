import assert from 'assert';
import { normalizeStepUnits, timeStepIsSeconds, timeStepSeconds, UnitStep } from '../stepUnits';
import { timeStepSecondsForFormat } from '../../utils/format';

// The server's copy: both must answer every case the same (ROO-30).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require('../../../server/services/stepUnits');

const step = (type: string, condition_type: string, condition_value: number): UnitStep => ({ type, condition_type, condition_value });

// [step, seconds it lasts]
const CASES: [UnitStep, number | null][] = [
  [step('warmup', 'time', 600), 600], // the reported bug: seconds in a minutes field
  [step('cooldown', 'time', 300), 300],
  [step('warmup', 'time', 10), 600], // a normal 10-minute warm-up
  [step('warmup', 'time', 45), 2700], // a long warm-up is possible
  [step('rest', 'time', 90), 90], // no rest lasts 90 minutes
  [step('recovery', 'time', 60), 60],
  [step('rest', 'time_sec', 90), 90],
  [step('interval', 'time', 35), 2100],
  [step('interval', 'time', 180), 10800], // a 180-minute long ride stays 3 hours
  [step('interval', 'time', 240), 240], // over 180 and a multiple of 30: seconds, as before
  [step('interval', 'time', 200), 12000], // not a multiple of 30: minutes
  [step('interval', 'time_sec', 45), 45],
  [step('interval', 'reps', 12), null],
  [step('interval', 'distance', 1300), null],
  [step('interval', 'time', 0), 0],
];

for (const [s, expected] of CASES) {
  const label = `${s.type} ${s.condition_type} ${s.condition_value}`;
  assert.strictEqual(timeStepSeconds(s), expected, `${label}: ${timeStepSeconds(s)} s, expected ${expected}`);
  assert.strictEqual(server.timeStepSeconds(s), timeStepSeconds(s), `${label}: server and app disagree`);
  assert.strictEqual(server.timeStepIsSeconds(s), timeStepIsSeconds(s), `${label}: server and app disagree`);
  if (s.condition_type === 'time') {
    assert.strictEqual(timeStepSecondsForFormat(s), timeStepSeconds(s), `${label}: format.ts's copy disagrees`);
  }
}

// Saving: only what cannot be minutes is rewritten; app and server rewrite the same steps.
const WORKOUTS: UnitStep[][] = [
  [
    step('warmup', 'time', 600),
    { type: 'repeat', iterations: 3, steps: [step('interval', 'distance', 1300), step('rest', 'time_sec', 120)] },
    step('cooldown', 'time', 300),
  ],
  [step('warmup', 'time', 10), step('interval', 'time', 35), step('cooldown', 'time', 5)],
  [{ type: 'repeat', iterations: 4, steps: [step('interval', 'time', 300), step('rest', 'time', 120)] }],
  [{ type: 'repeat', iterations: 1, steps: [step('interval', 'time', 300)] }],
  [step('interval', 'time', 240)],
  [],
];
const EXPECTED_CHANGES = [2, 0, 2, 0, 0, 0];
WORKOUTS.forEach((w, i) => {
  const app = normalizeStepUnits(w);
  const srv = server.normalizeStepUnits(w);
  assert.strictEqual(app.changed, EXPECTED_CHANGES[i], `workout ${i}: ${app.changed} changes, expected ${EXPECTED_CHANGES[i]}`);
  assert.deepStrictEqual(app, srv, `workout ${i}: server and app normalize differently`);
  if (!app.changed) assert.strictEqual(app.steps, w, `workout ${i}: unchanged steps keep their identity`);
});
assert.strictEqual(WORKOUTS[0][0].condition_type, 'time', 'the input is not modified');

console.log(`✅ stepUnits: ${CASES.length} steps and ${WORKOUTS.length} workouts, app and server agree`);
