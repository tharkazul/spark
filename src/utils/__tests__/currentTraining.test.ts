import assert from 'node:assert';
import { CURRENT_TRAINING_RANGES, currentTrainingAnswer, rangeLabel } from '../currentTraining';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require('../../../server/services/currentTraining');

for (const unit of ['km', 'h'] as const) {
  assert.deepStrictEqual([...CURRENT_TRAINING_RANGES[unit]].sort(), Object.keys(server.RANGES[unit]).sort(), `${unit}: same ranges as the server`);
  for (const r of CURRENT_TRAINING_RANGES[unit]) assert.ok(server.parseAnswer(currentTrainingAnswer(r, unit)), `${unit}:${r} is understood`);
}
assert.strictEqual(currentTrainingAnswer(null, 'km'), undefined, 'skipped');
assert.strictEqual(rangeLabel('15-30', 'km'), '15–30 km');
assert.strictEqual(rangeLabel('12+', 'h'), '12+ h');
console.log('✅ current training ranges');
