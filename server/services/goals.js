/**
 * Moving a race goal to another date from the coach chat (ROO-29).
 *
 * The coach could move workouts but not the race itself. A race moved in chat kept its old date
 * in milestones, the coach's own single source of truth: from then on it believed the race was
 * over, and the next morning two messages asked how it went. This moves the goal and sets off
 * the same follow-ups as the goal screen: the week around the old and new date is planned again
 * and the race plan moves with it (raceMoveReplan), the season is rebuilt and the goal facts
 * are synced.
 */
const db = require("./db");

const dbAll = (sql, params) => new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
const dbRun = (sql, params) => new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (d) => String(d || "").slice(0, 10);
const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

/** Amsterdam date, "YYYY-MM-DD". */
const amsterdamToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });

/** A real calendar date in YYYY-MM-DD (so no 2026-02-30). */
function isCalendarDate(s) {
  if (!DATE.test(String(s || ""))) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Which race goal the coach means: the one with this name, else the one on `from`, else the
 * only race the athlete has. Never a guess between several races.
 */
function pickRace(races, { name, from }) {
  const wanted = norm(name);
  if (wanted) {
    const exact = races.find((r) => norm(r.name) === wanted);
    if (exact) return exact;
    const partial = races.filter((r) => norm(r.name).includes(wanted) || wanted.includes(norm(r.name)));
    if (partial.length === 1) return partial[0];
  }
  if (isCalendarDate(from)) {
    const onDate = races.filter((r) => day(r.date) === from);
    if (onDate.length === 1) return onDate[0];
  }
  return races.length === 1 ? races[0] : null;
}

/**
 * Moves one race goal to `to`. Writes only the goal; call afterGoalsChanged once the caller's
 * transaction is committed.
 *
 * Returns { action: "moved", name, from, to } | { action: "unchanged", ... } |
 *         { action: "ignored", reason }.
 */
async function moveRaceGoal(userId, data, { now = new Date() } = {}) {
  const { name, from, to } = data || {};
  if (!isCalendarDate(to)) return { action: "ignored", reason: `no valid new date (${to})` };
  const today = amsterdamToday(now);
  if (to < today) return { action: "ignored", reason: `new date ${to} is in the past` };

  const races = (
    await dbAll(`SELECT id, name, date, is_main, goal_type FROM milestones WHERE user_id = ?`, [userId])
  ).filter((g) => (g.goal_type || "race") === "race" && isCalendarDate(day(g.date)));

  const race = pickRace(races, { name, from });
  if (!race) return { action: "ignored", reason: `no single race goal matches "${name || ""}"${from ? ` on ${from}` : ""}` };

  const oldDate = day(race.date);
  if (oldDate === to) return { action: "unchanged", name: race.name, from: oldDate, to };

  // Remembers the goals as they are now; a few seconds later the week is planned again
  // around the old and the new date, and the race plan moves along.
  await require("./raceMoveReplan").goalsAboutToChange(userId);
  await dbRun(`UPDATE milestones SET date = ? WHERE id = ? AND user_id = ?`, [to, race.id, userId]);
  return { action: "moved", name: race.name, from: oldDate, to };
}

/** The follow-ups the goal routes run after saving goals: season plan and goal facts. */
function afterGoalsChanged(userId) {
  require("./seasonPlan")
    .ensureSeasonFresh(userId)
    .catch((e) => console.warn(`[Goals] season refresh for user ${userId} failed:`, e.message));
  require("./athleteFacts")
    .syncGoalMilestones(userId)
    .catch((e) => console.warn(`[Goals] goal facts for user ${userId} not synced:`, e.message));
}

module.exports = { moveRaceGoal, afterGoalsChanged, pickRace, isCalendarDate };
