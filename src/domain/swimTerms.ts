/**
 * Gear and drills named in a swim step, in the languages rooka plans in (en, nl, de, fr, es, pt).
 * The patterns MUST stay identical to server/services/swimTerms.js, which the Garmin export uses.
 */
export type SwimGear = 'SWIM_PULL_BUOY' | 'SWIM_FINS' | 'SWIM_KICKBOARD' | 'SWIM_PADDLES' | 'SWIM_SNORKEL';

const EQUIPMENT: [SwimGear, RegExp][] = [
  ['SWIM_PULL_BUOY', /pull[\s-]?buoy|pullbuoy/i],
  ['SWIM_FINS', /\b(fins|flippers|vinnen|flossen|palmes|aletas|barbatanas|nadadeiras)\b/i],
  ['SWIM_KICKBOARD', /\b(kick\s?board|plankje|schwimmbrett|planche|prancha)\b/i],
  ['SWIM_PADDLES', /\b(paddles|peddels|plaquettes|palas|palmares?)\b/i],
  ['SWIM_SNORKEL', /\b(snorkel|schnorchel|tuba)\b/i],
];
/** "no paddles", "zonder vinnen": the word right before the gear says to leave it at home. */
const WITHOUT = /(?:^|[^a-zà-ÿ])(?:no|without|geen|zonder|ohne|kein|keine|sans|pas de|sin|sem)\s+$/i;

/** Every piece of gear a text asks for, in a fixed order. */
export function gearIn(text?: string | null): SwimGear[] {
  const s = String(text || '');
  return EQUIPMENT.filter(([, re]) =>
    [...s.matchAll(new RegExp(re.source, 'gi'))].some((m) => !WITHOUT.test(s.slice(0, m.index)))
  ).map(([key]) => key);
}
