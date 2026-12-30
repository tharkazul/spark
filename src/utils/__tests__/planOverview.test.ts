import assert from 'assert';
import { firstWeekWorkouts, planOverview, seasonHighlights } from '../planOverview';

const w = (date: string, sport = 'Run') => ({ id: date, date, sport, description: '', target_rooka: 0 });
const week = (index: number, volume: number, isCurrent = false) => ({ index, volume, isCurrent }) as any;

// Seven days from today, over the turn of the year, without rest days
const plan = [w('2027-01-05'), w('2027-01-01'), w('2026-12-30T00:00:00'), w('2026-12-31', 'Rest'), w('2027-01-06'), w('2026-12-29')];
assert.deepStrictEqual(firstWeekWorkouts(plan, '2026-12-30').map((x) => x.id), ['2026-12-30T00:00:00', '2027-01-01', '2027-01-05']);
assert.deepStrictEqual(firstWeekWorkouts(null, '2026-12-30'), []);

const season = { weeks: [week(1, 22, true), week(2, 45), week(3, 45), week(4, 12)] } as any;
assert.deepStrictEqual([seasonHighlights(season).first.index, seasonHighlights(season).biggest.index], [1, 2]);
assert.strictEqual(seasonHighlights({ weeks: [week(1, 10)] } as any).biggest.index, 1, 'no current week yet');

assert.strictEqual(planOverview(season, [], '2026-12-30')?.season, season);
assert.strictEqual(planOverview(null, plan, '2026-12-30')?.firstWeek.length, 3);
assert.strictEqual(planOverview({ weeks: [] } as any, [], '2026-12-30'), null);
assert.strictEqual(planOverview(null, [w('2026-12-31', 'Rest')], '2026-12-30'), null);

console.log('✅ Plan overview: first week, biggest week, and nothing when there is nothing to show');
