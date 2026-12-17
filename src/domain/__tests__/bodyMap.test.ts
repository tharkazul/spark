function assertOk(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}
function assertEqual<T>(actual: T, expected: T, msg?: string) {
  if (actual !== expected) {
    throw new Error(`Assertion failed${msg ? ` (${msg})` : ''}: expected ${String(expected)}, got ${String(actual)}`);
  }
}
import {
  BODY_MODEL_SPECS,
  BODY_VIEWBOX_WIDTH,
  BODY_VIEWBOX_HEIGHT,
  getBodyModel,
  getBodyModelSpec,
  BodyModelKey,
} from '../../constants/bodyModels';
import {
  BODY_PARTS_LOOKUP,
  PART_TO_MUSCLE_GROUP,
  getFatigueColor,
  partMatchesNiggle,
  getBodyPartFromCoordinates,
} from '../bodyMapLogic';
import { musclesForExercise, highlightPartsFor, bestViewFor } from '../exerciseMuscles';
import { en } from '../../locales/en';
import { nl } from '../../locales/nl';
import { de } from '../../locales/de';
import { es } from '../../locales/es';
import { fr } from '../../locales/fr';
import { pt } from '../../locales/pt';

console.log('🧬 Running ROO-28 High-Detail Anatomical Body Map tests...\n');

// 1. All 4 models exist, share 768x1344 viewBox, and have exact bilateral _left / _right symmetry
{
  assertEqual(BODY_VIEWBOX_WIDTH, 768);
  assertEqual(BODY_VIEWBOX_HEIGHT, 1344);

  const keys: BodyModelKey[] = ['male_front', 'male_back', 'female_front', 'female_back'];
  for (const key of keys) {
    const spec = BODY_MODEL_SPECS[key];
    assertOk(spec, `Missing model spec for ${key}`);
    assertOk(spec.outerContour.startsWith('M'), `${key} outerContour must be a valid SVG path`);
    assertOk(spec.innerBase.length >= 1, `${key} innerBase must contain at least 1 silhouette path`);
    assertOk(spec.elements.length >= 45, `${key} expected >= 45 anatomical polygons, got ${spec.elements.length}`);

    const counts: Record<string, number> = {};
    for (const el of spec.elements) {
      assertOk(el.d.startsWith('M'), `${key} element ${el.id} must have valid path d`);
      counts[el.id] = (counts[el.id] || 0) + 1;
    }

    for (const partId of Object.keys(counts)) {
      if (partId.endsWith('_left')) {
        const rightId = partId.replace(/_left$/, '_right');
        assertEqual(
          counts[partId],
          counts[rightId],
          `${key}: asymmetric polygon count between ${partId} (${counts[partId]}) and ${rightId} (${counts[rightId]})`
        );
      }
    }
  }

  // Backwards-compatible getBodyModel(gender, size, view) signature still works for all sizes
  assertEqual(
    getBodyModel('male', 'small', 'front').length,
    getBodyModelSpec('male', 'front').elements.length
  );
  assertEqual(
    getBodyModel('female', 'medium', 'back').length,
    getBodyModelSpec('female', 'back').elements.length
  );
  console.log('  ✅ 1. All 4 models (male/female × front/back) have complete contours and exact bilateral symmetry');
}

// 2. Every distinct polygon ID maps to PART_TO_MUSCLE_GROUP, BODY_PARTS_LOOKUP, and all 6 locales
{
  const locales: Record<string, Record<string, string>> = {
    en: en.bodyParts,
    nl: nl.bodyParts,
    de: de.bodyParts,
    es: es.bodyParts,
    fr: fr.bodyParts,
    pt: pt.bodyParts,
  };

  const allPartIds = new Set<string>();
  for (const spec of Object.values(BODY_MODEL_SPECS)) {
    for (const el of spec.elements) {
      allPartIds.add(el.id);
    }
  }

  for (const partId of allPartIds) {
    assertOk(PART_TO_MUSCLE_GROUP[partId], `Missing PART_TO_MUSCLE_GROUP mapping for "${partId}"`);
    assertOk(BODY_PARTS_LOOKUP[partId], `Missing BODY_PARTS_LOOKUP label for "${partId}"`);
    for (const [lang, dict] of Object.entries(locales)) {
      assertOk(
        typeof dict[partId] === 'string' && dict[partId].trim().length > 0,
        `Missing ${lang}.bodyParts.${partId} translation`
      );
    }
  }
  console.log(`  ✅ 2. All ${allPartIds.size} anatomical part IDs map to muscle load groups and all 6 languages`);
}

// 3. ExerciseInfoSheet integration: primary & secondary exercise highlights map to actual polygons
{
  const exercises = [
    'Bulgarian Split Squat',
    'Romanian Deadlift',
    'Standing Calf Raise',
    'Copenhagen Side Plank',
    'Clamshell Band Walk',
    'Pull-Up',
    'Bench Press',
  ];

  const allFrontAndBackParts = new Set<string>([
    ...Object.keys(BODY_MODEL_SPECS.male_front.partAnchors),
    ...Object.keys(BODY_MODEL_SPECS.male_back.partAnchors),
  ]);

  for (const ex of exercises) {
    const muscles = musclesForExercise(ex);
    assertOk(muscles, `Expected muscle mapping for ${ex}`);
    const highlight = highlightPartsFor(muscles);
    const view = bestViewFor(muscles);
    assertOk(view === 'front' || view === 'back', `Invalid view for ${ex}`);
    for (const pid of Object.keys(highlight)) {
      assertOk(allFrontAndBackParts.has(pid), `${ex} highlighted unknown part "${pid}"`);
    }
  }
  console.log('  ✅ 3. ExerciseInfoSheet muscle highlights resolve cleanly onto new vector polygons');
}

// 4. Backwards compatibility of partMatchesNiggle across new and legacy logged niggles
{
  assertEqual(partMatchesNiggle('shin_left', 'shin_left'), true);
  assertEqual(partMatchesNiggle('shin_left', 'left_shin'), true);
  assertEqual(partMatchesNiggle('shin_left', 'shin_right'), false);

  // Legacy plural/singular & compound keys saved by LogNiggleModal
  assertEqual(partMatchesNiggle('glutes_left', 'left_glute'), true);
  assertEqual(partMatchesNiggle('hamstrings_right', 'right_hamstring'), true);
  assertEqual(partMatchesNiggle('quads_left', 'left_quad'), true);
  assertEqual(partMatchesNiggle('calves_right', 'right_calf'), true);
  assertEqual(partMatchesNiggle('heel_left', 'left_ankle_foot'), true);
  assertEqual(partMatchesNiggle('heel_left', 'achilles_left'), true);
  assertEqual(partMatchesNiggle('foot_right', 'right_ankle_foot'), true);
  assertEqual(partMatchesNiggle('lower_abs', 'core'), true);
  assertEqual(partMatchesNiggle('adductors_left', 'left_groin'), true);
  assertEqual(partMatchesNiggle('it_band_right', 'right_it_band'), true);
  assertEqual(partMatchesNiggle('lower_back_left', 'lower_back'), true);
  assertEqual(partMatchesNiggle('traps_right', 'upper_back'), true);
  assertEqual(partMatchesNiggle('head', 'head_neck'), true);

  console.log('  ✅ 4. partMatchesNiggle preserves 100% compatibility with legacy and new runner niggles');
}

// 5. Coordinate fallback hit-testing & anatomical Left/Right convention
{
  // Front view: viewer's right (x > 383) is athlete's LEFT shin; viewer's left (x < 383) is athlete's RIGHT shin
  assertEqual(getBodyPartFromCoordinates(455, 1025, 'front', 'male'), 'shin_left');
  assertEqual(getBodyPartFromCoordinates(305, 1025, 'front', 'male'), 'shin_right');

  // Back view: viewer's left (x < 383) is athlete's LEFT calf/Achilles; viewer's right (x > 383) is athlete's RIGHT
  assertEqual(getBodyPartFromCoordinates(315, 980, 'back', 'female'), 'calves_left');
  assertEqual(getBodyPartFromCoordinates(455, 1120, 'back', 'female'), 'heel_right');

  // Fatigue color gradient sanity check
  assertEqual(getFatigueColor(0), 'rgb(16, 185, 129)');
  assertEqual(getFatigueColor(100), 'rgb(239, 68, 68)');

  console.log('  ✅ 5. Coordinate hit-testing & anatomical Left/Right orientation verified across front & back');
}

console.log('\n🎉 All ROO-28 Body Map tests passed!');
