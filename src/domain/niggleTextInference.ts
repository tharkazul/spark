/**
 * Guesses the body region an athlete means from what they type in the Log Niggle sheet
 * (English, Dutch, German, Spanish, French, Portuguese), so the region chip and side are
 * preselected while they type.
 *
 * Words are matched whole, never in the middle of another word: the Portuguese "pé" (foot)
 * must not fire on "upper" or "speed", nor the French "aine" (groin) on "strained".
 * - "knee*"      matches words that start with "knee" (knees, kneecap)
 * - "pie"        matches only the word "pie"
 * - "lower back" matches those words next to each other
 *
 * Some words mean something else in another language: Dutch "heel" = very, "enkel" = only,
 * "pols" = heart rate; English "lies". Those are WEAK: they count only when no other
 * region matched, so "mijn knie doet heel veel pijn" stays a knee.
 */

export type NiggleSide = 'left' | 'right';

export interface InferredNigglePart {
  baseKey: string;
  side: NiggleSide;
}

interface RegionWords {
  key: string;
  /** Regions without a left/right always report side 'left' (the modal's default). */
  central?: boolean;
  words: string[];
  weak?: string[];
}

/** First match wins, so more specific regions come before broader ones (heel before foot). */
const REGION_WORDS: RegionWords[] = [
  {
    key: 'heel',
    words: ['heels', 'achill*', 'aquil*', 'soleus', 'hiel*', 'ferse*', 'talon', 'talons', 'talón', 'calcanhar*'],
    weak: ['heel'],
  },
  {
    key: 'foot',
    words: [
      'foot', 'feet', 'forefoot', 'midfoot', 'plantar*', 'ankle*', 'toe', 'toes', 'toenail*',
      'voet', 'voeten', 'voetzool*', 'voetboog*', 'fuß', 'füße', 'fuss', 'fußsohle*', 'fußgelenk*', 'knöchel*',
      'pie', 'pies', 'tobillo*', 'pied', 'pieds', 'cheville*', 'pé', 'pés', 'tornozelo*',
    ],
    weak: ['enkel*'],
  },
  {
    key: 'shin',
    words: ['shin', 'shins', 'shinsplint*', 'tibia*', 'scheen*', 'schienbein*', 'espinilla*', 'canela*'],
  },
  {
    key: 'calves',
    words: ['calf', 'calfs', 'calves', 'gastroc*', 'kuit*', 'wade', 'waden*', 'gemelo*', 'pantorrilla*', 'mollet*', 'gémeo*', 'gemeo*'],
  },
  {
    key: 'it_band',
    words: ['itb', 'itband', 'it band', 'iliotibial*'],
  },
  {
    key: 'knee',
    words: ['knee*', 'patell*', 'menisc*', 'knie*', 'rodilla*', 'genou*', 'joelho*'],
  },
  {
    key: 'hamstrings',
    words: ['hamstring*', 'isquio*', 'ischio*'],
  },
  {
    key: 'adductors',
    words: ['groin*', 'adduct*', 'addukt*', 'aduct*', 'adutor*', 'inner thigh', 'inner thighs', 'leiste*', 'ingle', 'aine', 'virilha*'],
    weak: ['lies*'],
  },
  {
    key: 'quads',
    words: ['quad*', 'thigh', 'thighs', 'bovenbeen*', 'oberschenkel*', 'cuádr*', 'cuadr*', 'cuisse*'],
  },
  {
    key: 'hips',
    words: ['hip', 'hips', 'hipflexor*', 'tfl', 'flexor*', 'heup*', 'hüft*', 'cadera*', 'hanche*', 'anca', 'ancas'],
  },
  {
    key: 'glutes',
    words: ['glut*', 'glút*', 'piriformis', 'butt', 'buttock*', 'bil', 'billen', 'bilspier*', 'gesäß*', 'fessier*'],
  },
  {
    key: 'lower_back',
    central: true,
    words: ['lower back', 'low back', 'lumba*', 'spine', 'onderrug', 'unterer rücken', 'bas du dos', 'lombar*', 'lombaire*'],
  },
  {
    key: 'upper_back',
    central: true,
    words: ['upper back', 'trap', 'traps', 'trapez*', 'trapèz*', 'trapéz*', 'trapecio*', 'rhomboid*', 'bovenrug', 'nacken'],
  },
  {
    key: 'shoulder',
    words: ['shoulder*', 'rotator*', 'deltoid*', 'schouder*', 'schulter*', 'hombro*', 'épaule*', 'epaule*', 'ombro*'],
  },
  {
    key: 'arm',
    words: ['arm', 'arms', 'bicep*', 'tricep*', 'elbow*', 'wrist*', 'forearm*', 'onderarm*', 'unterarm*', 'elleboog*'],
    weak: ['pols'],
  },
  {
    key: 'chest',
    central: true,
    words: ['chest', 'pec', 'pecs', 'pectoral*', 'borst*', 'brust*', 'pecho*', 'poitrine*', 'peito*'],
  },
  {
    key: 'core',
    central: true,
    words: ['core', 'abs', 'abdom*', 'buik*', 'bauch*', 'abdos'],
  },
  {
    key: 'head_neck',
    central: true,
    words: [
      'neck*', 'cervical*', 'head', 'headache*', 'nek*', 'hoofd', 'hoofdpijn', 'kopf*',
      'cuello', 'cou', 'tête', 'pescoço', 'cabeça',
    ],
  },
];

/** Words that mean "right" (EN, NL, DE, ES, FR, PT). Anything else defaults to left. */
const RIGHT_WORDS = new Set([
  'right',
  'rechts', 'rechter', 'rechte', 'rechten', 'rechtes',
  'derecha', 'derecho',
  'droite', 'droit',
  'direita', 'direito',
]);

const FALLBACK_KEY = 'heel';

/** Splits on anything that is not a letter or digit; keeps accented Latin letters, ß and œ. */
const NON_WORD = /[^a-z0-9ß-ÿœ]+/;

/** Dutch writes the side into the word ("rechterknie", "linkerkuit"): split it off. */
const DUTCH_SIDE_PREFIX = /^(linker|rechter)(.{3,})$/;

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const word of text.toLowerCase().split(NON_WORD)) {
    if (!word) continue;
    const dutchSide = DUTCH_SIDE_PREFIX.exec(word);
    if (dutchSide) tokens.push(dutchSide[1], dutchSide[2]);
    else tokens.push(word);
  }
  return tokens;
}

function entryMatches(entry: string, tokens: string[], joined: string): boolean {
  if (entry.includes(' ')) return joined.includes(` ${entry} `);
  if (entry.endsWith('*')) {
    const stem = entry.slice(0, -1);
    return tokens.some((token) => token.startsWith(stem));
  }
  return tokens.includes(entry);
}

export function inferBodyPartFromText(text: string): InferredNigglePart {
  const tokens = tokenize(text || '');
  const joined = ` ${tokens.join(' ')} `;
  const side: NiggleSide = tokens.some((token) => RIGHT_WORDS.has(token)) ? 'right' : 'left';

  const find = (pick: (region: RegionWords) => string[] | undefined) =>
    REGION_WORDS.find((region) => (pick(region) || []).some((entry) => entryMatches(entry, tokens, joined)));

  const region = find((r) => r.words) || find((r) => r.weak);
  if (!region) return { baseKey: FALLBACK_KEY, side };
  return { baseKey: region.key, side: region.central ? 'left' : side };
}
