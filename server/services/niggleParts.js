/**
 * Canonical niggle body_part normalization, alias matching, and human-readable labels
 * shared between POST /api/niggles, Coach Chat (log_niggle / resolve_niggle), and auto-healing prompts.
 *
 * Keeps 100% alignment with the 49 anatomical vector polygon IDs in src/constants/bodyModels.ts
 * while remaining backwards-compatible with legacy coarse IDs (e.g. left_calf, left_ankle_foot, core).
 */

const CANONICAL_LABELS = {
  head: "Head",
  neck: "Neck",
  head_neck: "Head & Neck",
  shoulder_left: "Left Shoulder",
  shoulder_right: "Right Shoulder",
  rear_delt_left: "Left Rear Deltoid",
  rear_delt_right: "Right Rear Deltoid",
  traps_left: "Left Trapezius",
  traps_right: "Right Trapezius",
  upper_back: "Upper Back & Shoulders",
  chest_left: "Left Chest",
  chest_right: "Right Chest",
  chest: "Chest & Pectorals",
  lats_left: "Left Latissimus",
  lats_right: "Right Latissimus",
  lower_back_left: "Left Lower Back",
  lower_back_right: "Right Lower Back",
  lower_back: "Lower Back & Spine",
  biceps_left: "Left Biceps",
  biceps_right: "Right Biceps",
  triceps_left: "Left Triceps",
  triceps_right: "Right Triceps",
  forearm_left: "Left Forearm",
  forearm_right: "Right Forearm",
  hand_left: "Left Hand & Wrist",
  hand_right: "Right Hand & Wrist",
  left_arm: "Left Arm & Elbow",
  right_arm: "Right Arm & Elbow",
  abs_left: "Left Abdominals",
  abs_right: "Right Abdominals",
  lower_abs: "Lower Abdominals",
  obliques_left: "Left Obliques",
  obliques_right: "Right Obliques",
  core: "Core & Abdominals",
  hips_left: "Left Hip Flexor",
  hips_right: "Right Hip Flexor",
  glutes_left: "Left Glute",
  glutes_right: "Right Glute",
  adductors_left: "Left Inner Thigh & Groin",
  adductors_right: "Right Inner Thigh & Groin",
  quads_left: "Left Quadricep",
  quads_right: "Right Quadricep",
  it_band_left: "Left IT Band",
  it_band_right: "Right IT Band",
  hamstrings_left: "Left Hamstring",
  hamstrings_right: "Right Hamstring",
  knee_left: "Left Knee",
  knee_right: "Right Knee",
  shin_left: "Left Shin",
  shin_right: "Right Shin",
  calves_left: "Left Calf",
  calves_right: "Right Calf",
  heel_left: "Left Heel & Achilles",
  heel_right: "Right Heel & Achilles",
  foot_left: "Left Foot",
  foot_right: "Right Foot",
  left_ankle_foot: "Left Ankle & Foot",
  right_ankle_foot: "Right Ankle & Foot",
};

const DIRECT_SYNONYMS = {
  // Bilateral legacy -> canonical SVG IDs
  left_shoulder: "shoulder_left",
  right_shoulder: "shoulder_right",
  left_rear_delt: "rear_delt_left",
  right_rear_delt: "rear_delt_right",
  left_trap: "traps_left",
  right_trap: "traps_right",
  left_traps: "traps_left",
  right_traps: "traps_right",
  trap_left: "traps_left",
  trap_right: "traps_right",
  left_chest: "chest_left",
  right_chest: "chest_right",
  left_lat: "lats_left",
  right_lat: "lats_right",
  lat_left: "lats_left",
  lat_right: "lats_right",
  left_lower_back: "lower_back_left",
  right_lower_back: "lower_back_right",
  left_bicep: "biceps_left",
  right_bicep: "biceps_right",
  bicep_left: "biceps_left",
  bicep_right: "biceps_right",
  left_biceps: "biceps_left",
  right_biceps: "biceps_right",
  left_tricep: "triceps_left",
  right_tricep: "triceps_right",
  tricep_left: "triceps_left",
  tricep_right: "triceps_right",
  left_triceps: "triceps_left",
  right_triceps: "triceps_right",
  left_forearm: "forearm_left",
  right_forearm: "forearm_right",
  left_elbow: "forearm_left",
  right_elbow: "forearm_right",
  left_hand: "hand_left",
  right_hand: "hand_right",
  left_wrist: "hand_left",
  right_wrist: "hand_right",
  wrist_left: "hand_left",
  wrist_right: "hand_right",
  left_abs: "abs_left",
  right_abs: "abs_right",
  left_oblique: "obliques_left",
  right_oblique: "obliques_right",
  left_obliques: "obliques_left",
  right_obliques: "obliques_right",
  oblique_left: "obliques_left",
  oblique_right: "obliques_right",
  left_hip: "hips_left",
  right_hip: "hips_right",
  hip_left: "hips_left",
  hip_right: "hips_right",
  left_hip_flexor: "hips_left",
  right_hip_flexor: "hips_right",
  hip_flexor_left: "hips_left",
  hip_flexor_right: "hips_right",
  left_glute: "glutes_left",
  right_glute: "glutes_right",
  glute_left: "glutes_left",
  glute_right: "glutes_right",
  left_glutes: "glutes_left",
  right_glutes: "glutes_right",
  left_adductor: "adductors_left",
  right_adductor: "adductors_right",
  adductor_left: "adductors_left",
  adductor_right: "adductors_right",
  left_adductors: "adductors_left",
  right_adductors: "adductors_right",
  left_groin: "adductors_left",
  right_groin: "adductors_right",
  groin_left: "adductors_left",
  groin_right: "adductors_right",
  left_quad: "quads_left",
  right_quad: "quads_right",
  quad_left: "quads_left",
  quad_right: "quads_right",
  left_quads: "quads_left",
  right_quads: "quads_right",
  left_it_band: "it_band_left",
  right_it_band: "it_band_right",
  left_itb: "it_band_left",
  right_itb: "it_band_right",
  itb_left: "it_band_left",
  itb_right: "it_band_right",
  left_hamstring: "hamstrings_left",
  right_hamstring: "hamstrings_right",
  hamstring_left: "hamstrings_left",
  hamstring_right: "hamstrings_right",
  left_hamstrings: "hamstrings_left",
  right_hamstrings: "hamstrings_right",
  left_knee: "knee_left",
  right_knee: "knee_right",
  left_shin: "shin_left",
  right_shin: "shin_right",
  left_calf: "calves_left",
  right_calf: "calves_right",
  calf_left: "calves_left",
  calf_right: "calves_right",
  left_calves: "calves_left",
  right_calves: "calves_right",
  left_achilles: "heel_left",
  right_achilles: "heel_right",
  achilles_left: "heel_left",
  achilles_right: "heel_right",
  left_heel: "heel_left",
  right_heel: "heel_right",
  left_foot: "foot_left",
  right_foot: "foot_right",
  left_plantar: "foot_left",
  right_plantar: "foot_right",
  ankle_foot_left: "left_ankle_foot",
  ankle_foot_right: "right_ankle_foot",
};

/**
 * Normalizes any coach or client body_part string into the canonical Rooka Body Map ID.
 */
function normalizeNigglePart(rawPart) {
  if (!rawPart || typeof rawPart !== "string") return "";
  const cleaned = rawPart
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return DIRECT_SYNONYMS[cleaned] || cleaned;
}

const COMPOUND_CHILDREN = {
  head_neck: new Set(["head", "neck"]),
  upper_back: new Set(["traps_left", "traps_right", "rear_delt_left", "rear_delt_right"]),
  lower_back: new Set(["lower_back_left", "lower_back_right"]),
  chest: new Set(["chest_left", "chest_right"]),
  core: new Set(["abs_left", "abs_right", "lower_abs", "obliques_left", "obliques_right"]),
  left_arm: new Set(["biceps_left", "triceps_left", "forearm_left"]),
  right_arm: new Set(["biceps_right", "triceps_right", "forearm_right"]),
  left_ankle_foot: new Set(["foot_left", "heel_left"]),
  right_ankle_foot: new Set(["foot_right", "heel_right"]),
};

/**
 * Returns true if two body_part strings refer to the same anatomical part
 * (or if one is a legacy compound bucket containing the other, e.g. left_ankle_foot <-> heel_left).
 */
function nigglePartsMatch(partA, partB) {
  const a = normalizeNigglePart(partA);
  const b = normalizeNigglePart(partB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (COMPOUND_CHILDREN[a] && COMPOUND_CHILDREN[a].has(b)) return true;
  if (COMPOUND_CHILDREN[b] && COMPOUND_CHILDREN[b].has(a)) return true;
  return false;
}

/**
 * Returns true when `candidate` is a more specific sub-region than `existing`
 * (e.g. upgrading legacy `left_ankle_foot` to `heel_left` when the athlete clarifies Achilles pain).
 */
function isMoreSpecificPart(existing, candidate) {
  const e = normalizeNigglePart(existing);
  const c = normalizeNigglePart(candidate);
  return Boolean(COMPOUND_CHILDREN[e] && COMPOUND_CHILDREN[e].has(c));
}

/**
 * Readable label for AI prompts ("Left Shin [shin_left]" or "Left Shin").
 */
function getNigglePartLabel(rawPart) {
  const norm = normalizeNigglePart(rawPart);
  return CANONICAL_LABELS[norm] || String(rawPart || "").replace(/_/g, " ");
}

module.exports = {
  CANONICAL_LABELS,
  normalizeNigglePart,
  nigglePartsMatch,
  isMoreSpecificPart,
  getNigglePartLabel,
};
