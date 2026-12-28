import assert from 'assert';
import { EVENT_TYPES } from '../../types/season';
import { distanceChoices, pickedDistance, raceHints, RaceSuggestion } from '../racePick';

const race = (over: Partial<RaceSuggestion>): RaceSuggestion => ({
  name: 'R', city: null, country: null, sport: 'Running', distances: ['marathon'], date: '2027-04-11', lastDay: null, ...over,
});

assert.strictEqual(pickedDistance(race({})), 'marathon');
assert.strictEqual(pickedDistance(race({ distances: ['marathon', 'half'] })), '', 'the athlete picks when there are more');

assert.deepStrictEqual(distanceChoices(null), EVENT_TYPES);
const choices = distanceChoices(race({ distances: ['ironman', '70.3'] }));
assert.deepStrictEqual(choices.slice(0, 2), ['ironman', '70.3']);
assert.deepStrictEqual([...choices].sort(), [...EVENT_TYPES].sort(), 'nothing missing or double');

assert.deepStrictEqual(raceHints(null, '', ''), []);
assert.deepStrictEqual(raceHints(race({}), '2027-04-11', 'marathon'), []);
assert.deepStrictEqual(raceHints(race({ date: null }), '', 'marathon'), ['noDate']);
assert.deepStrictEqual(raceHints(race({ date: null }), '2027-09-19', 'marathon'), []);
assert.deepStrictEqual(raceHints(race({ lastDay: '2027-04-14' }), '2027-04-11', 'marathon'), ['days']);
assert.deepStrictEqual(raceHints(race({ distances: ['marathon', 'half'] }), '2027-04-11', ''), ['distance']);
assert.deepStrictEqual(raceHints(race({ distances: ['marathon', 'half'] }), '2027-04-11', 'half'), []);

console.log('racePick: all passed');
