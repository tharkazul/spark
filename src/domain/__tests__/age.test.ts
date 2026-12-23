import assert from 'assert';
import { AGE_MAX, AGE_MIN, isUsableAge } from '../../utils/age';

// The server drops an age the app would refuse, so both must agree on the limits.
const server = require('../../../server/services/zones');

assert.strictEqual(AGE_MIN, server.AGE_MIN);
assert.strictEqual(AGE_MAX, server.AGE_MAX);
for (const age of ['', '9', '10', '35', '100', '101', '325', null, undefined]) {
  assert.strictEqual(isUsableAge(age), server.isUsableAge(age), `app and server agree on ${age}`);
}
console.log('🎉 Age limits are the same in the app and on the server');
