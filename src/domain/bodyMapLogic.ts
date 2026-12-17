import { MuscleGroup } from './muscleLoad';
import {
  getBodyModelSpec,
  BODY_VIEWBOX_WIDTH,
  BODY_VIEWBOX_HEIGHT,
  BodyGender,
  BodyView,
} from '../constants/bodyModels';

export const BODY_PARTS_LOOKUP: Record<string, string> = {
  // Front Single Parts
  head: 'Head',
  neck: 'Neck',
  lower_abs: 'Lower Abdominals',

  // Front Paired Parts (Person's anatomical side: left / right)
  shoulder_left: 'Left Shoulder',
  shoulder_right: 'Right Shoulder',
  chest_left: 'Left Chest',
  chest_right: 'Right Chest',
  abs_left: 'Left Abdominals',
  abs_right: 'Right Abdominals',
  obliques_left: 'Left Obliques',
  obliques_right: 'Right Obliques',
  biceps_left: 'Left Biceps',
  biceps_right: 'Right Biceps',
  forearm_left: 'Left Forearm',
  forearm_right: 'Right Forearm',
  hand_left: 'Left Hand & Wrist',
  hand_right: 'Right Hand & Wrist',
  hips_left: 'Left Hip Flexor',
  hips_right: 'Right Hip Flexor',
  adductors_left: 'Left Inner Thigh & Groin',
  adductors_right: 'Right Inner Thigh & Groin',
  quads_left: 'Left Quadricep',
  quads_right: 'Right Quadricep',
  knee_left: 'Left Knee',
  knee_right: 'Right Knee',
  shin_left: 'Left Shin',
  shin_right: 'Right Shin',
  foot_left: 'Left Foot',
  foot_right: 'Right Foot',

  // Back Paired Parts
  traps_left: 'Left Trapezius',
  traps_right: 'Right Trapezius',
  rear_delt_left: 'Left Rear Deltoid',
  rear_delt_right: 'Right Rear Deltoid',
  lats_left: 'Left Latissimus',
  lats_right: 'Right Latissimus',
  lower_back_left: 'Left Lower Back',
  lower_back_right: 'Right Lower Back',
  triceps_left: 'Left Triceps',
  triceps_right: 'Right Triceps',
  glutes_left: 'Left Glute',
  glutes_right: 'Right Glute',
  it_band_left: 'Left IT Band',
  it_band_right: 'Right IT Band',
  hamstrings_left: 'Left Hamstring',
  hamstrings_right: 'Right Hamstring',
  calves_left: 'Left Calf',
  calves_right: 'Right Calf',
  heel_left: 'Left Heel & Achilles',
  heel_right: 'Right Heel & Achilles',
  achilles_left: 'Left Heel & Achilles',
  achilles_right: 'Right Heel & Achilles',

  // Legacy mappings for backwards compatibility with existing logs
  head_neck: 'Head & Neck',
  left_shoulder: 'Left Shoulder',
  right_shoulder: 'Right Shoulder',
  chest: 'Chest & Pectorals',
  upper_back: 'Upper Back & Shoulders',
  lower_back: 'Lower Back & Spine',
  core: 'Core & Abdominals',
  left_arm: 'Left Arm & Elbow',
  right_arm: 'Right Arm & Elbow',
  left_glute: 'Left Glute',
  right_glute: 'Right Glute',
  left_quad: 'Left Quadricep',
  right_quad: 'Right Quadricep',
  left_hamstring: 'Left Hamstring',
  right_hamstring: 'Right Hamstring',
  left_knee: 'Left Knee',
  right_knee: 'Right Knee',
  left_calf: 'Left Calf & Shin',
  right_calf: 'Right Calf & Shin',
  left_ankle_foot: 'Left Ankle & Foot',
  right_ankle_foot: 'Right Ankle & Foot',
};

/**
 * Maps each SVG body part ID to one of the 6 core muscle groups modeled in muscleLoad.ts.
 */
export const PART_TO_MUSCLE_GROUP: Record<string, MuscleGroup> = {
  // Quads & Lateral Thigh / Knee
  quads_left: 'quads',
  quads_right: 'quads',
  knee_left: 'quads',
  knee_right: 'quads',
  it_band_left: 'quads',
  it_band_right: 'quads',

  // Calves, Shins, Achilles & Feet
  calves_left: 'calves',
  calves_right: 'calves',
  shin_left: 'calves',
  shin_right: 'calves',
  foot_left: 'calves',
  foot_right: 'calves',
  heel_left: 'calves',
  heel_right: 'calves',
  achilles_left: 'calves',
  achilles_right: 'calves',

  // Hamstrings
  hamstrings_left: 'hamstrings',
  hamstrings_right: 'hamstrings',

  // Glutes, Hips & Adductors
  glutes_left: 'glutes',
  glutes_right: 'glutes',
  hips_left: 'glutes',
  hips_right: 'glutes',
  adductors_left: 'glutes',
  adductors_right: 'glutes',

  // Core, Abdominals & Lower Back
  abs_left: 'core',
  abs_right: 'core',
  lower_abs: 'core',
  obliques_left: 'core',
  obliques_right: 'core',
  lower_back_left: 'core',
  lower_back_right: 'core',

  // Upper Body, Shoulders & Arms
  chest_left: 'upper',
  chest_right: 'upper',
  shoulder_left: 'upper',
  shoulder_right: 'upper',
  biceps_left: 'upper',
  biceps_right: 'upper',
  forearm_left: 'upper',
  forearm_right: 'upper',
  hand_left: 'upper',
  hand_right: 'upper',
  traps_left: 'upper',
  traps_right: 'upper',
  rear_delt_left: 'upper',
  rear_delt_right: 'upper',
  lats_left: 'upper',
  lats_right: 'upper',
  triceps_left: 'upper',
  triceps_right: 'upper',
  head: 'upper',
  neck: 'upper',
};

/**
 * Parts the map colours by heart & recovery strain instead of muscle fatigue, while that
 * strain is above none (an active niggle still wins). The body-part sheet explains them.
 */
export const CARDIO_STRAIN_PARTS: readonly string[] = ['chest_left', 'chest_right', 'abs_left', 'abs_right'];

/**
 * Calculates continuous RGB color gradient from fresh green towards fatigued red.
 */
export function getFatigueColor(pct: number): string {
  const stops: [number, [number, number, number]][] = [
    [0, [16, 185, 129]],    // #10B981 (Fresh green)
    [25, [34, 197, 94]],    // #22C55E (Healthy green)
    [45, [132, 204, 22]],   // #84CC16 (Lime / Building)
    [65, [245, 158, 11]],   // #F59E0B (Amber / Moderate)
    [80, [249, 115, 22]],   // #F97316 (Orange / High)
    [100, [239, 68, 68]],   // #EF4444 (Red / Exhausted)
  ];

  const clamped = Math.max(0, Math.min(100, pct));
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i];
    const [p1, c1] = stops[i + 1];
    if (clamped >= p0 && clamped <= p1) {
      const ratio = (clamped - p0) / (p1 - p0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * ratio);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * ratio);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * ratio);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return '#EF4444';
}

/**
 * Robust matching between SVG part IDs and niggle body_part strings (current & legacy).
 */
export const partMatchesNiggle = (svgPartId: string, nigglePartId: string): boolean => {
  if (!svgPartId || !nigglePartId) return false;
  const s = svgPartId.toLowerCase().trim();
  const n = nigglePartId.toLowerCase().trim();
  if (s === n) return true;

  // Bilateral inversion e.g. shoulder_left <-> left_shoulder
  const sParts = s.split('_');
  if (sParts.length === 2) {
    if (sParts[1] === 'left' && n === `left_${sParts[0]}`) return true;
    if (sParts[1] === 'right' && n === `right_${sParts[0]}`) return true;
    if (sParts[0] === 'left' && n === `${sParts[1]}_left`) return true;
    if (sParts[0] === 'right' && n === `${sParts[1]}_right`) return true;
  }

  // Quads
  if (s === 'quads_left' && (n === 'left_quad' || n === 'quad_left' || n === 'quads')) return true;
  if (s === 'quads_right' && (n === 'right_quad' || n === 'quad_right' || n === 'quads')) return true;

  // Hamstrings (singular/plural legacy logs)
  if (s === 'hamstrings_left' && (n === 'left_hamstring' || n === 'hamstring_left' || n === 'hamstrings')) return true;
  if (s === 'hamstrings_right' && (n === 'right_hamstring' || n === 'hamstring_right' || n === 'hamstrings')) return true;

  // Glutes & Hips (singular/plural legacy logs)
  if (s === 'glutes_left' && (n === 'left_glute' || n === 'glute_left' || n === 'glutes')) return true;
  if (s === 'glutes_right' && (n === 'right_glute' || n === 'glute_right' || n === 'glutes')) return true;
  if (s === 'hips_left' && (n === 'left_hip' || n === 'hip_left')) return true;
  if (s === 'hips_right' && (n === 'right_hip' || n === 'hip_right')) return true;

  // Adductors / Groin
  if (s === 'adductors_left' && (n === 'left_adductor' || n === 'adductor_left' || n === 'left_groin' || n === 'groin_left')) return true;
  if (s === 'adductors_right' && (n === 'right_adductor' || n === 'adductor_right' || n === 'right_groin' || n === 'groin_right')) return true;

  // IT Band
  if (s === 'it_band_left' && (n === 'left_it_band' || n === 'itb_left' || n === 'left_itb')) return true;
  if (s === 'it_band_right' && (n === 'right_it_band' || n === 'itb_right' || n === 'right_itb')) return true;

  // Calves
  if (s === 'calves_left' && (n === 'left_calf' || n === 'calf_left' || n === 'calves')) return true;
  if (s === 'calves_right' && (n === 'right_calf' || n === 'calf_right' || n === 'calves')) return true;

  // Feet / Ankles / Heels / Achilles
  if (
    (s === 'foot_left' || s === 'heel_left') &&
    (n === 'left_ankle_foot' || n === 'ankle_foot_left' || n === 'left_foot' || (s === 'heel_left' && (n === 'achilles_left' || n === 'left_achilles')))
  ) {
    return true;
  }
  if (
    (s === 'foot_right' || s === 'heel_right') &&
    (n === 'right_ankle_foot' || n === 'ankle_foot_right' || n === 'right_foot' || (s === 'heel_right' && (n === 'achilles_right' || n === 'right_achilles')))
  ) {
    return true;
  }

  // Arms / Delts
  if ((s === 'biceps_left' || s === 'forearm_left' || s === 'triceps_left') && n === 'left_arm') return true;
  if ((s === 'biceps_right' || s === 'forearm_right' || s === 'triceps_right') && n === 'right_arm') return true;

  // Back / Torso / Core
  if ((s === 'traps_left' || s === 'traps_right' || s === 'rear_delt_left' || s === 'rear_delt_right') && n === 'upper_back') return true;
  if ((s === 'lower_back_left' || s === 'lower_back_right') && n === 'lower_back') return true;
  if ((s === 'abs_left' || s === 'abs_right' || s === 'lower_abs' || s === 'obliques_left' || s === 'obliques_right') && n === 'core') return true;
  if ((s === 'chest_left' || s === 'chest_right') && n === 'chest') return true;
  if ((s === 'head' || s === 'neck') && n === 'head_neck') return true;

  return false;
};

/**
 * Nearest-polygon fallback hit-testing in 768x1344 viewBox coordinates
 * (also transparently rescales legacy 200x460 coordinates if passed).
 */
export const getBodyPartFromCoordinates = (
  x: number,
  y: number,
  view: BodyView,
  gender: BodyGender = 'male'
): string | null => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const isLegacySpace = x <= 205 && y <= 465;
  const svgX = isLegacySpace ? (x / 200) * BODY_VIEWBOX_WIDTH : x;
  const svgY = isLegacySpace ? (y / 460) * BODY_VIEWBOX_HEIGHT : y;

  if (svgX < 50 || svgX > BODY_VIEWBOX_WIDTH - 50 || svgY < 15 || svgY > BODY_VIEWBOX_HEIGHT - 40) {
    return null;
  }

  const spec = getBodyModelSpec(gender, view);
  let bestId: string | null = null;
  let bestDistSq = Infinity;

  for (const el of spec.elements) {
    const dx = svgX - el.cx;
    const dy = svgY - el.cy;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestId = el.id;
    }
  }

  return bestDistSq <= 135 * 135 ? bestId : null;
};
