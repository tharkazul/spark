import type { Ionicons } from '@expo/vector-icons';
import type { TrainingMethodKey } from '../types/season';

/** The qualities in the method sheet's chart, in order. */
export const EFFECT_KEYS = ['endurance', 'threshold', 'vo2max', 'speed', 'race'] as const;
export type EffectKey = (typeof EFFECT_KEYS)[number];

/**
 * The training methods rooka runs as blocks (server/services/trainingMethods.js). The server
 * sends only the key; names and explanations live in the locales (trainingMethod.*). Here: the
 * evidence level and citation (mirroring the server's catalogue), and for the chart what each
 * method trains (0-3, a coaching judgement, not measured gains) and how hard it feels.
 */
export const METHOD_META: Record<
  TrainingMethodKey,
  {
    evidence: 'strong' | 'moderate' | 'practice';
    cite?: string;
    icon: keyof typeof Ionicons.glyphMap;
    /** endurance, threshold, VO2max, speed, race-specific; 0-3. */
    effects: [number, number, number, number, number];
    /** How hard the key session feels, on a 1-10 scale. */
    feels: [number, number];
  }
> = {
  aerobic_base: { evidence: 'moderate', cite: 'Seiler', icon: 'leaf-outline', effects: [3, 1, 1, 1, 0], feels: [2, 4] },
  norwegian_4x4: { evidence: 'strong', cite: 'Helgerud et al., 2007', icon: 'pulse', effects: [1, 2, 3, 0, 1], feels: [8, 9] },
  intervals_30_15: { evidence: 'moderate', cite: 'Rønnestad et al., 2015', icon: 'repeat', effects: [1, 2, 3, 1, 0], feels: [8, 9] },
  threshold: { evidence: 'practice', cite: 'Daniels', icon: 'speedometer-outline', effects: [2, 3, 1, 0, 2], feels: [6, 7] },
  norwegian_singles: { evidence: 'practice', cite: 'Ingebrigtsen / Bakken', icon: 'trending-up', effects: [3, 3, 1, 0, 1], feels: [5, 6] },
  sprint_intervals: { evidence: 'strong', cite: 'Gibala et al.', icon: 'flash-outline', effects: [0, 1, 3, 2, 0], feels: [9, 10] },
  race_pace_long: { evidence: 'practice', cite: 'Pfitzinger', icon: 'flag-outline', effects: [3, 2, 0, 0, 3], feels: [5, 7] },
  bricks: { evidence: 'practice', icon: 'swap-horizontal', effects: [2, 1, 0, 0, 3], feels: [5, 7] },
  compromised_running: { evidence: 'practice', icon: 'barbell-outline', effects: [1, 2, 1, 0, 3], feels: [7, 8] },
  css_swim: { evidence: 'practice', icon: 'water-outline', effects: [1, 3, 1, 0, 2], feels: [6, 7] },
};

export function isMethodKey(key: unknown): key is TrainingMethodKey {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(METHOD_META, key);
}
