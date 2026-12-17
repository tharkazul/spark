import assert from 'assert';
import { FATIGUE_BANDS, calendarDaysAgo, fatigueBand, fatigueSources, partFatigue } from '../bodyPartStatus';
import { PART_TO_MUSCLE_GROUP } from '../bodyMapLogic';
import { MUSCLE_GROUPS, MuscleLoadActivity, decayedMuscleLoad, fatiguePercentages } from '../muscleLoad';
import { en } from '../../locales/en';
import { nl } from '../../locales/nl';
import { de } from '../../locales/de';
import { es } from '../../locales/es';
import { fr } from '../../locales/fr';
import { pt } from '../../locales/pt';

// 1. Bands start at the colour stops of getFatigueColor, so the word matches the map colour.
assert.deepStrictEqual(FATIGUE_BANDS.map((b) => b.min), [0, 25, 45, 65, 80]);
const expected: [number, string][] = [
  [0, 'fresh'], [24, 'fresh'], [25, 'building'], [44, 'building'], [45, 'moderate'],
  [64, 'moderate'], [65, 'high'], [79, 'high'], [80, 'veryHigh'], [99, 'veryHigh'], [NaN, 'fresh'],
];
for (const [pct, band] of expected) assert.strictEqual(fatigueBand(pct), band, `${pct}% should read ${band}`);

// 2. A part reads the score of its muscle group, the one the map colours it with.
const NOW = new Date('2026-12-17T08:00:00');
const week: MuscleLoadActivity[] = [
  { sport_type: 'Run', name: 'Intervals', start_date: '2026-12-16T18:30:00', rooka_score: 85 },
  { sport_type: 'Ride', name: 'Endurance ride', start_date: '2026-12-14T10:00:00', rooka_score: 120 },
  { sport_type: 'Run', name: 'Long run', start_date: '2026-12-13T09:00:00', rooka_score: 140 },
  { sport_type: 'WeightTraining', name: 'Gym', start_date: '2026-12-15T19:00:00', moving_time_min: 45 },
  { sport_type: 'Run', name: 'Too old', start_date: '2026-12-08T09:00:00', rooka_score: 200 },
];
const scores = fatiguePercentages(week, NOW);
for (const [part, group] of Object.entries(PART_TO_MUSCLE_GROUP)) {
  assert.strictEqual(partFatigue(part, scores), scores[group], `${part} reads ${group}`);
}
assert.strictEqual(partFatigue('left_calf', scores), null, 'legacy ids have no fatigue of their own');
assert.strictEqual(partFatigue('quads_left', null), null);

// 3. The sessions add up to exactly the load behind the map's percentage, biggest first.
const loads = decayedMuscleLoad(week, NOW);
for (const group of MUSCLE_GROUPS) {
  const sources = fatigueSources(week, group, NOW);
  const sum = sources.reduce((n, s) => n + s.load, 0);
  assert.ok(Math.abs(sum - loads[group]) < 1e-9, `${group}: sessions sum to ${sum}, model says ${loads[group]}`);
  for (let i = 1; i < sources.length; i++) assert.ok(sources[i - 1].load >= sources[i].load, `${group} sorted`);
  assert.ok(!sources.some((s) => s.activity.name === 'Too old'), 'sessions past the 7-day window are left out');
}
const calves = fatigueSources(week, 'calves', NOW);
assert.strictEqual(calves[0].activity.name, 'Intervals', 'yesterday evening\'s intervals weigh most on the calves');
assert.strictEqual(calves[0].daysAgo, 1, 'last night is "yesterday", not "today"');

// 4. Calendar days in local time
assert.strictEqual(calendarDaysAgo('2026-12-17T06:00:00', NOW), 0);
assert.strictEqual(calendarDaysAgo('2026-12-16T23:30:00', NOW), 1);
assert.strictEqual(calendarDaysAgo('2026-12-13T09:00:00', NOW), 4);
assert.strictEqual(calendarDaysAgo(null, NOW), 0);

// 5. Every sheet string, and a label for every band, in all six languages.
const sheetKeys = Object.keys(en.bodyPartSheet);
for (const b of FATIGUE_BANDS) assert.ok(sheetKeys.includes(`fatigue_${b.band}`), `en has fatigue_${b.band}`);
for (const [lang, locale] of Object.entries({ nl, de, es, fr, pt })) {
  const sheet = (locale as any).bodyPartSheet || {};
  for (const key of sheetKeys) assert.ok(typeof sheet[key] === 'string' && sheet[key].length > 0, `${lang} has bodyPartSheet.${key}`);
  assert.ok(String(sheet.daysAgo).includes('{count}'), `${lang} daysAgo keeps {count}`);
  assert.ok(String(sheet.mostlyFrom).includes('{sessions}'), `${lang} mostlyFrom keeps {sessions}`);
}

console.log('✅ bodyPartStatus: fatigue bands, part scores, session breakdown and 6 languages');
