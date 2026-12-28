/**
 * Strokes, drills and gear named in a swim step, in the languages rooka plans in
 * (en, nl, de, fr, es, pt). The Garmin export and the app's workout page both read them here.
 * The patterns MUST stay identical to src/domain/swimTerms.ts.
 */
const STROKES = [
  ["IM", /\b(IM|medley|wisselslag|lagen|4 nages|estilos)\b/i],
  ["BACKSTROKE", /\b(backstroke|back|rugslag|rücken|dos|espalda|costas)\b/i],
  ["BREASTSTROKE", /\b(breaststroke|breast|schoolslag|brust|brasse|braza|bruços|brucos|peito)\b/i],
  ["BUTTERFLY", /\b(butterfly|fly|vlinderslag|schmetterling|delfin|papillon|mariposa|borboleta)\b/i],
  ["FREESTYLE", /\b(freestyle|free|crawl|borstcrawl|kraul|freistil|crol|libre|livre)\b/i],
  ["CHOICE", /\b(choice|keuze|wahl|choix|escolha)\b/i],
  ["MIXED", /\b(mixed|gemengd|gemischt|misto)\b/i],
];
const EQUIPMENT = [
  ["SWIM_PULL_BUOY", /pull[\s-]?buoy|pullbuoy/i],
  ["SWIM_FINS", /\b(fins|flippers|vinnen|flossen|palmes|aletas|barbatanas|nadadeiras)\b/i],
  ["SWIM_KICKBOARD", /\b(kick\s?board|plankje|schwimmbrett|planche|prancha)\b/i],
  ["SWIM_PADDLES", /\b(paddles|peddels|plaquettes|palas|palmares?)\b/i],
  ["SWIM_SNORKEL", /\b(snorkel|schnorchel|tuba)\b/i],
];
const DRILLS = [
  ["KICK", /\b(kick|benen|beine|beinschlag|battements|patada|pernada)\b/i],
  ["PULL", /\b(pull|armen|arme|bras|brazos|braçada|bracada)\b|pull[\s-]?buoy/i],
];
/** "no paddles", "zonder vinnen": the word right before the gear says to leave it at home. */
const WITHOUT = /(?:^|[^a-zà-ÿ])(?:no|without|geen|zonder|ohne|kein|keine|sans|pas de|sin|sem)\s+$/i;

function firstMatch(table, text) {
  const hit = table.find(([, re]) => re.test(text));
  return hit ? hit[0] : null;
}

const strokeOf = (text) => firstMatch(STROKES, String(text || ""));
const drillOf = (text) => firstMatch(DRILLS, String(text || ""));

/** Every piece of gear a text asks for, in a fixed order. */
function gearIn(text) {
  const s = String(text || "");
  return EQUIPMENT.filter(([, re]) =>
    [...s.matchAll(new RegExp(re.source, "gi"))].some((m) => !WITHOUT.test(s.slice(0, m.index)))
  ).map(([key]) => key);
}

/** How the plan writers name swim steps, so the app and the watch recognise stroke and gear. */
const SWIM_STEP_RULE = `SWIM STEPS: write the set in 'steps_json' the way a swim coach does. Every swim step gets a short "exerciseName" with the drill or stroke, and the gear if it uses any ("Catch-up drill with fins", "Freestyle with pull buoy", "Kick with kickboard"), in the athlete's language. Gear you mention in 'details' MUST also be in the name of the step that uses it. Lengths go in "distance" (meters), rest at the wall is a "rest" step in "time_sec". A set that mixes parts ("4 x 50 m as 25 drill + 25 easy") is one repeat block with a step per part. Beginners get plain sessions: one stroke, no gear they haven't said they own.`;

module.exports = { STROKES, EQUIPMENT, DRILLS, strokeOf, drillOf, gearIn, SWIM_STEP_RULE };
