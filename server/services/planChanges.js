/**
 * What the coach changed in the plan from the chat, as before/after summaries per day:
 * sport, planned minutes, hardest zone and rooka target. No text: neither the athlete's
 * message nor the workout descriptions. Read by scripts/coach-usage-report.js to learn
 * what athletes ask to adjust (2 Dec 2026: a third of all chat messages change the plan,
 * and the old version of a rewritten day was not kept anywhere).
 */
const db = require("./db");
const { plannedMinutes } = require("./morningSchedule");

// Table: plan_changes (db.js).

const REST = /^(rest|recovery|mobility)$/i;

function parseSteps(row) {
  if (Array.isArray(row.steps)) return row.steps;
  try {
    const s = JSON.parse(row.steps_json || "[]");
    return Array.isArray(s) ? s : [];
  } catch (_) {
    return [];
  }
}

/** { date, sport, min, zone, rooka } for a micro_plan row or a coach plan entry. */
function summarize(row) {
  const steps = parseSteps(row);
  const flat = steps.flatMap((s) => (s.type === "repeat" ? s.steps || [] : [s]));
  const zones = flat.map((s) => Number(s.zone)).filter((z) => z > 0);
  return {
    date: String(row.date || "").slice(0, 10),
    sport: String(row.sport || "").trim() || "Other",
    min: Math.round(plannedMinutes(steps, row.sport)) || null,
    zone: zones.length ? Math.max(...zones) : null,
    rooka: row.target_rooka != null ? Math.round(Number(row.target_rooka)) : null,
  };
}

function record(userId, source, changeDay, beforeRows, afterRows) {
  return new Promise((resolve) =>
    db.run(
      `INSERT INTO plan_changes (user_id, source, change_day, before_json, after_json) VALUES (?, ?, ?, ?, ?)`,
      [userId, source, changeDay, JSON.stringify(beforeRows.map(summarize)), JSON.stringify(afterRows.map(summarize))],
      () => resolve(),
    ),
  );
}

const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/**
 * What kinds of change one plan change contains, from its before/after summaries:
 * moved, cancelled, added, swapped sport, longer, shorter, harder, easier, rewritten.
 * Plus how far ahead it was and how many days it touched.
 */
function classify(changeDay, before, after) {
  const training = (list) => list.filter((w) => !REST.test(w.sport));
  const b = training(before);
  const a = training(after);
  const kinds = [];
  const usedB = new Set();
  const usedA = new Set();

  // Same day, same sport: an edit.
  a.forEach((w, i) => {
    const j = b.findIndex((x, k) => !usedB.has(k) && x.date === w.date && x.sport.toLowerCase() === w.sport.toLowerCase());
    if (j < 0) return;
    usedA.add(i);
    usedB.add(j);
    const old = b[j];
    const dMin = old.min && w.min ? w.min - old.min : 0;
    const dZone = old.zone && w.zone ? w.zone - old.zone : 0;
    if (dMin >= 3) kinds.push("longer");
    if (dMin <= -3) kinds.push("shorter");
    if (dZone > 0) kinds.push("harder");
    if (dZone < 0) kinds.push("easier");
    if (Math.abs(dMin) < 3 && !dZone) kinds.push("rewritten (same length and zone)");
  });
  // Same sport on another day: moved.
  a.forEach((w, i) => {
    if (usedA.has(i)) return;
    const j = b.findIndex((x, k) => !usedB.has(k) && x.sport.toLowerCase() === w.sport.toLowerCase() && x.date !== w.date);
    if (j < 0) return;
    usedA.add(i);
    usedB.add(j);
    kinds.push("moved to another day");
  });
  // Another sport on the same day: swapped.
  a.forEach((w, i) => {
    if (usedA.has(i)) return;
    const j = b.findIndex((x, k) => !usedB.has(k) && x.date === w.date);
    if (j < 0) return;
    usedA.add(i);
    usedB.add(j);
    kinds.push("swapped sport");
  });
  a.forEach((w, i) => !usedA.has(i) && kinds.push("added a session"));
  b.forEach((w, k) => !usedB.has(k) && kinds.push("cancelled (rest)"));

  const dates = [...new Set([...before, ...after].map((w) => w.date))].sort();
  const lead = dates.length ? dayDiff(changeDay, dates[0]) : null;
  const when = lead == null ? "unknown" : lead <= 0 ? "today" : lead === 1 ? "tomorrow" : lead <= 6 ? "later this week" : "a week or more ahead";
  return { kinds: kinds.length ? [...new Set(kinds)] : ["no change"], when, days: dates.length };
}

module.exports = { summarize, record, classify };
