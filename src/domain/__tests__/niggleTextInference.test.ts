import assert from 'assert';
import { inferBodyPartFromText } from '../niggleTextInference';

type Case = [text: string, baseKey: string, side?: 'left' | 'right'];

const cases: Case[] = [
  // Short foreign words must not fire inside English words
  ['upper back is tight', 'upper_back'],
  ['sore pecs after bench', 'chest'],
  ['hamstring pain after speed work', 'hamstrings'],
  ['strained my quad', 'quads'],
  ['strained my hip flexor', 'hips'],
  ['pain after the warm up in my hip', 'hips'],
  ['hurt my knee playing football', 'knee'],
  ['the pain lies in my knee', 'knee'],
  ['tingling in my glute', 'glutes'],

  // Dutch: side inside the word, and "heel"/"enkel" as ordinary words
  ['mijn rechterknie doet pijn', 'knee', 'right'],
  ['rechter kuit is stijf', 'calves', 'right'],
  ['linkerkuit trekt', 'calves', 'left'],
  ['mijn knie doet heel veel pijn', 'knee'],
  ['enkel bij het lopen pijn in mijn scheen', 'shin'],
  ['achillespees rechts', 'heel', 'right'],
  ['liesblessure', 'adductors'],
  ['verstuikte enkel', 'foot'],

  // Other languages
  ['Schmerzen im rechten Knie', 'knee', 'right'],
  ['dolor en el pie derecho', 'foot', 'right'],
  ["douleur à l'aine gauche", 'adductors', 'left'],
  ['dor no pé direito', 'foot', 'right'],

  // English basics still work
  ['heel pain after my long run', 'heel'],
  ['right achilles is sore', 'heel', 'right'],
  ['IT-band pain on the right', 'it_band', 'right'],
  ['lower back tight after the ride', 'lower_back'],
  ['right shoulder clicks when swimming', 'shoulder', 'right'],
];

let failures = 0;
for (const [text, baseKey, side] of cases) {
  const result = inferBodyPartFromText(text);
  const ok = result.baseKey === baseKey && (!side || result.side === side);
  if (!ok) {
    failures++;
    console.log(`  ❌ "${text}" → ${result.baseKey}/${result.side}, expected ${baseKey}${side ? `/${side}` : ''}`);
  }
}

// "mobility" used to match the Dutch "bil" (glute) inside the word
assert.notStrictEqual(inferBodyPartFromText('sore after a mobility session').baseKey, 'glutes', 'mobility is not a glute');
// Nothing recognised falls back to the default region on the left
assert.deepStrictEqual(inferBodyPartFromText(''), { baseKey: 'heel', side: 'left' });
// Central regions always report left, even when "right" is mentioned
assert.strictEqual(inferBodyPartFromText('right side of my lower back').side, 'left');

assert.strictEqual(failures, 0, `${failures} niggle text case(s) failed`);
console.log(`✅ niggleTextInference: ${cases.length} sentences matched the right region and side`);
