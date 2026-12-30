import assert from 'assert';
import { AGE_MAX, AGE_MIN, birthYears, dateOfBirthFromYear, maxHrFromBirthYear } from '../../utils/age';

// The server works out the age and max heart rate again, so both must agree for every year on offer.
const server = require('../../../server/services/zones');

assert.strictEqual(AGE_MIN, server.AGE_MIN);
assert.strictEqual(AGE_MAX, server.AGE_MAX);
const years = birthYears();
assert.strictEqual(years[0], new Date().getFullYear() - 100);
assert.strictEqual(years[years.length - 1], new Date().getFullYear() - 10);
for (const year of years) {
  const age = server.ageFromDateOfBirth(dateOfBirthFromYear(year));
  assert.ok(server.isUsableAge(age), `${year} is accepted by the server`);
  assert.strictEqual(maxHrFromBirthYear(year), server.maxHrFromAge(age), `same max heart rate for ${year}`);
}
assert.strictEqual(maxHrFromBirthYear(1990, 2027), maxHrFromBirthYear(1990, 2026) - 1);
console.log('🎉 Every birth year gives the same max heart rate in the app and on the server');
