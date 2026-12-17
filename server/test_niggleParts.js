const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  CANONICAL_LABELS,
  normalizeNigglePart,
  nigglePartsMatch,
  isMoreSpecificPart,
  getNigglePartLabel,
} = require("./services/niggleParts");

console.log("🩺 Running Server Niggle Allocation & Alias Compatibility tests...");

// 1. Every anatomical part ID in src/constants/bodyModels.ts is recognized by server niggleParts.js
{
  const bodyModelsSrc = fs.readFileSync(
    path.join(__dirname, "../src/constants/bodyModels.ts"),
    "utf8"
  );
  const jsonStr = bodyModelsSrc
    .split("BODY_MODEL_SPECS: Record<BodyModelKey, BodyModelSpec> = ")[1]
    .split(";\n\nexport function getBodyModelSpec")[0];
  const specs = JSON.parse(jsonStr);

  const allSvgIds = new Set();
  for (const spec of Object.values(specs)) {
    for (const el of spec.elements) {
      allSvgIds.add(el.id);
    }
  }

  for (const id of allSvgIds) {
    assert.strictEqual(
      normalizeNigglePart(id),
      id,
      `Canonical SVG ID "${id}" should remain "${id}" after normalization`
    );
    assert.ok(
      CANONICAL_LABELS[id],
      `Missing CANONICAL_LABELS entry on server for SVG ID "${id}"`
    );
  }
  console.log(`  ✅ 1. All ${allSvgIds.size} SVG body-part IDs are canonicalized & labeled on the server`);
}

// 2. Legacy and inverted coach aliases normalize to canonical Body Map IDs
{
  assert.strictEqual(normalizeNigglePart("left_shin"), "shin_left");
  assert.strictEqual(normalizeNigglePart("right_calf"), "calves_right");
  assert.strictEqual(normalizeNigglePart("left_achilles"), "heel_left");
  assert.strictEqual(normalizeNigglePart("achilles_right"), "heel_right");
  assert.strictEqual(normalizeNigglePart("left_it_band"), "it_band_left");
  assert.strictEqual(normalizeNigglePart("right_itb"), "it_band_right");
  assert.strictEqual(normalizeNigglePart("left_groin"), "adductors_left");
  assert.strictEqual(normalizeNigglePart("right_adductor"), "adductors_right");
  assert.strictEqual(normalizeNigglePart("left_hip_flexor"), "hips_left");
  assert.strictEqual(normalizeNigglePart("left_glute"), "glutes_left");
  assert.strictEqual(normalizeNigglePart("right_hamstring"), "hamstrings_right");
  assert.strictEqual(normalizeNigglePart("left_quad"), "quads_left");
  assert.strictEqual(normalizeNigglePart("right_knee"), "knee_right");
  assert.strictEqual(normalizeNigglePart("left_shoulder"), "shoulder_left");
  assert.strictEqual(normalizeNigglePart("right_wrist"), "hand_right");
  console.log("  ✅ 2. Legacy and inverted coach body_part strings normalize to canonical SVG IDs");
}

// 3. Cross-matching & specificity upgrades between compound legacy keys and fine-grained Body Map IDs
{
  assert.strictEqual(nigglePartsMatch("left_quad", "quads_left"), true);
  assert.strictEqual(nigglePartsMatch("left_glute", "glutes_left"), true);
  assert.strictEqual(nigglePartsMatch("left_ankle_foot", "heel_left"), true);
  assert.strictEqual(nigglePartsMatch("left_ankle_foot", "foot_left"), true);
  assert.strictEqual(nigglePartsMatch("left_ankle_foot", "heel_right"), false);
  assert.strictEqual(nigglePartsMatch("core", "lower_abs"), true);
  assert.strictEqual(nigglePartsMatch("lower_back", "lower_back_right"), true);

  assert.strictEqual(isMoreSpecificPart("left_ankle_foot", "heel_left"), true);
  assert.strictEqual(isMoreSpecificPart("heel_left", "left_ankle_foot"), false);
  assert.strictEqual(isMoreSpecificPart("core", "lower_abs"), true);

  assert.strictEqual(getNigglePartLabel("shin_left"), "Left Shin");
  assert.strictEqual(getNigglePartLabel("it_band_right"), "Right IT Band");
  console.log("  ✅ 3. Compound-to-specific matching & readable prompt labels verified");
}

// 4. Coach prompt rules explicitly teach the new fine-grained runner regions
{
  const rules = fs.readFileSync(
    path.join(__dirname, "prompts/coach_chat_rules.md"),
    "utf8"
  );
  for (const requiredKey of [
    "shin_left",
    "calves_left",
    "heel_left",
    "foot_left",
    "it_band_left",
    "adductors_left",
    "hips_left",
    "lower_abs",
    "quads_left",
    "hamstrings_left",
    "glutes_left",
  ]) {
    assert.ok(
      rules.includes(requiredKey),
      `coach_chat_rules.md is missing "${requiredKey}"`
    );
  }
  console.log("  ✅ 4. coach_chat_rules.md includes all fine-grained runner body-part IDs");
}

console.log("🎉 All server niggle allocation tests passed!");
