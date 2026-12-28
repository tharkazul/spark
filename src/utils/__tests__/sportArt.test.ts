/// <reference types="node" />
// Ball and racket sports, planned as a run, get their own art; a skipped session shows on its rest day.
// Run: npx sucrase-node src/utils/__tests__/sportArt.test.ts
import assert from 'assert';

// Images are required outside Metro: hand back their path.
const Module = require('module');
const origLoad = Module._load;
Module._load = function (request: string, ...rest: any[]) {
  if (/\.(png|webp)$/.test(request)) return request.split('/').pop();
  if (request === 'react-native' || request === '@expo/vector-icons') return {};
  if (request.endsWith('constants/theme')) return { sportColor: () => '#000' };
  return origLoad.call(this, request, ...rest);
};
const { getSportArt } = require('../sportIcons');

const cases: [string | undefined, string | undefined, string][] = [
  ['Run', 'Tennis training', 'racquet'],
  ['Run', 'Padel met vrienden', 'racquet'],
  ['Run', 'Voetbal', 'soccer'],
  ['Run', 'Basketball', 'basketball'],
  ['Run', 'Golf', 'golf'],
  ['Run', 'Hockey training', 'default'],
  ['Run', 'Volleybal', 'default'],
  ['Run', 'Rugby', 'default'],
  ['Tennis', undefined, 'racquet'],
  ['Run', 'Easy run', 'run'],
  ['Bike', 'Ride to tennis', 'bike'],
  // Only a word that starts with "ride" is cycling.
  ['Run', 'Aerobic base & strides', 'run'],
  ['Run', 'Stride drills', 'run'],
  ['Run', 'Bridesmaid 5k', 'run'],
  [undefined, 'Long rides', 'bike'],
  [undefined, 'Easy-ride', 'bike'],
  ['VirtualRide', undefined, 'bike'],
  ['EBikeRide', undefined, 'bike'],
  ['MountainBikeRide', undefined, 'bike'],
  ['GravelRide', undefined, 'bike'],
  ['Strength', 'Strength for hockey', 'strength'],
  ['Walk', 'Hike', 'hike'],
];
for (const [sport, title, art] of cases) {
  assert.strictEqual(getSportArt(sport, title, 'dark'), `${art}-placeholder.webp`, `${sport} / ${title}`);
  assert.strictEqual(getSportArt(sport, title, 'light'), `light-${art}-placeholder.webp`, `${sport} / ${title} (light)`);
}
console.log('✅ sport art: ball and racket sports get their own');
